import { createServer } from 'node:http'

/** What the fake model does next: say something, or call tools. */
export type Turn = { say?: string; call?: [name: string, args: object][]; tokens?: number; status?: number; forever?: boolean }
export type Request = { messages: { role: string; content: string; tool_calls?: { function: { name: string } }[] }[]; tools?: { function: { name: string } }[]; tool_choice?: string }

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** For tests: a model that answers with one turn after the other, and says what it was asked. `hungUp` is called if the connection closes before it is done. */
export function fakeModel({ next, onAsked, hungUp }: { next: () => Turn | undefined; onAsked: (request: Request) => void; hungUp: () => void }) {
  let n = 0
  return createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    onAsked(JSON.parse(body))
    const id = ++n
    const turn = next() ?? { say: 'Nothing left to say.' }
    if (turn.status) return void res.writeHead(turn.status, { 'content-type': 'application/json' }).end('{"error":{"message":"SECRET DETAIL"}}')
    res.on('close', () => res.writableFinished || hungUp())
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    const send = (more: object) => void res.write(`data: ${JSON.stringify({ id: `m${id}`, object: 'chat.completion.chunk', model: 'fake', ...more })}\n\n`)
    const delta = (d: object) => send({ choices: [{ index: 0, delta: d, finish_reason: null }] })
    while (turn.forever && !res.destroyed) {
      delta({ content: 'on and on ' })
      await wait(10)
    }
    // In small pieces, so that citations arrive cut in two.
    for (const piece of turn.say?.match(/[^]{1,5}/g) ?? []) delta({ content: piece })
    turn.call?.forEach(([name, args], index) => delta({ tool_calls: [{ index, id: `call-${id}-${index}`, type: 'function', function: { name, arguments: JSON.stringify(args) } }] }))
    send({ choices: [{ index: 0, delta: {}, finish_reason: turn.call ? 'tool_calls' : 'stop' }] })
    const tokens = turn.tokens ?? 100
    send({ choices: [], usage: { prompt_tokens: tokens - 10, completion_tokens: 10, total_tokens: tokens, cost: 0.001 } })
    res.end('data: [DONE]\n\n')
  })
}
