import type { BaseChatModel } from '@langchain/core/language_models/chat_models'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { text } from 'node:stream/consumers'
import { z } from 'zod'
import { createModel } from '../agents/model.ts'
import { isBusy, whenFree, type Db } from '../db.ts'
import { startTrace } from '../tracing.ts'
import { answer, type LIMITS } from './agent.ts'
import { closeUnfinished, findChat, readMessages, saveAnswer, showParts, startAnswer } from './store.ts'

export const MAX_QUESTION = 4_000
/** Conversations that can be answered at the same time. */
const MAX_RUNNING = 3
const BUSY = 'The database is busy, most likely with an import. Try again in a moment.'

const Body = z.object({
  /** Null starts a new conversation. */
  chatId: z.number().int().positive().nullable().default(null),
  text: z.string().trim().min(1, 'Ask something first').max(MAX_QUESTION, `A question can have ${MAX_QUESTION} characters at most`),
  /** A question of yours to replace, together with everything after it. */
  replaceFrom: z.number().int().positive().nullable().default(null),
  source: z.string().nullable().default(null),
})

/**
 * POST /chat asks a question and streams the answer, one JSON object per line:
 *   { type: "start", chatId, title, questionId, answerId }
 *   { type: "text", text }         more of the answer
 *   { type: "part", part }         a lookup that starts or ends, or a suggested change
 *   { type: "end", parts, status, note, cost }   everything once more, as it was stored
 * Closing the connection stops the model.
 */
export function chatHandler(db: Db, options: { model?: () => BaseChatModel | null; limits?: typeof LIMITS } = {}) {
  const { model: getModel = () => createModel(process.env, 'CHAT') } = options
  /** The conversations being answered. `done` resolves once the answer is stored. */
  const running = new Map<number, { stop: AbortController; done: Promise<void> }>()
  const startedAt = Date.now()
  // Only those of before, because by the time the database is free there can be new ones.
  void whenFree(() => closeUnfinished(db, startedAt)).catch((err) => console.error('Chat:', err instanceof Error ? err.message : err))

  /** Nobody waits for what this returns, so an error that got out would end the whole server. */
  return async (req: IncomingMessage, res: ServerResponse) => {
    const refuse = (status: number, error: string) => void res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify({ error }))
    try {
      await handle(req, res, refuse)
    } catch (err) {
      if (!isBusy(err)) console.error(err)
      if (res.headersSent) res.destroy()
      // Not 503, which tells the dashboard that no model is set up.
      else if (isBusy(err)) refuse(423, BUSY)
      else refuse(500, 'Something went wrong here. The log says what.')
    }
  }

  async function handle(req: IncomingMessage, res: ServerResponse, refuse: (status: number, error: string) => void) {
    if (req.method !== 'POST') return refuse(405, 'Use POST')
    // A form can't send JSON, so together with the missing CORS headers this keeps other websites out as well.
    if (!/^application\/json\s*(;|$)/i.test(req.headers['content-type'] ?? '')) return refuse(415, 'Send application/json')
    if (Number(req.headers['content-length'] ?? Infinity) > 50_000) return refuse(413, 'That is too long')

    let body: z.output<typeof Body>
    try {
      body = Body.parse(JSON.parse(await text(req)))
    } catch (err) {
      return refuse(400, err instanceof z.ZodError ? err.issues[0].message : 'This is not valid JSON')
    }
    const { chatId, replaceFrom, source } = body
    if (chatId !== null && !findChat(db, chatId)) return refuse(404, 'This conversation no longer exists')
    // You stopped it a moment ago, and this is the next question.
    const last = running.get(chatId ?? 0)
    if (last?.stop.signal.aborted) await last.done
    if (chatId !== null && running.has(chatId)) return refuse(409, 'This conversation is still being answered')
    if (running.size >= MAX_RUNNING) return refuse(429, 'Other conversations are still being answered. Wait for one of them, or stop it.')
    const before = chatId === null ? [] : readMessages(db, chatId)
    if (replaceFrom !== null && before.find((m) => m.id === replaceFrom)?.role !== 'user') return refuse(404, 'This question no longer exists')
    const model = getModel()
    if (!model) return refuse(503, 'No model is set up')

    const ids = startAnswer(db, { chatId, text: body.text, replaceFrom, model: (model as { model?: string }).model ?? 'unknown' })
    const stop = new AbortController()
    let finished = () => {}
    const done = new Promise<void>((resolve) => (finished = resolve))
    running.set(ids.chatId, { stop, done })
    // Also fires after a normal end, when there is nothing left to stop.
    res.on('close', () => stop.abort())
    res.writeHead(200, { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' })
    const send = (event: object) => void (res.destroyed || res.write(`${JSON.stringify(event)}\n`))
    let stored = false
    try {
      send({ type: 'start', chatId: ids.chatId, title: findChat(db, ids.chatId)!.title, questionId: ids.questionId, answerId: ids.answerId })
      const trace = startTrace('chat', { stage: 'chat', source: 'chat', chatUsageId: ids.usageId })
      const result = await answer({
        db, model, text: body.text, source, answerId: ids.answerId, signal: stop.signal, emit: send, trace, limits: options.limits,
        history: replaceFrom === null ? before : before.filter((m) => m.id < replaceFrom),
      })
      trace.end(result.status === 'failed' ? result.note : undefined)
      // It was paid for, so it waits for an import that is writing.
      await whenFree(() => saveAnswer(db, ids, result))
      stored = true
      const { status, note, cost } = result
      send({ type: 'end', parts: showParts(db, result.parts), status, note, cost })
    } catch (err) {
      // Not the model: something here is broken. The answer must not stay "running".
      console.error(err)
      // It is there, and must not be replaced by an empty one.
      if (stored) return send({ type: 'end', parts: [], status: 'failed', note: 'Your answer is stored, but could not be shown. Load this page again.', cost: 0 })
      const note = isBusy(err) ? BUSY : 'Something went wrong here. The log says what.'
      send({ type: 'end', parts: [], status: 'failed', note, cost: 0 })
      await whenFree(() => saveAnswer(db, ids, { parts: [], status: 'failed', note, tokens: 0, cost: 0 }))
    } finally {
      running.delete(ids.chatId)
      finished()
      res.end()
    }
  }
}
