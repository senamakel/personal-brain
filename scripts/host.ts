import { readFileSync } from 'node:fs'

/** What the MCP server gets of .env.langfuse.local: the keys to record its calls, and no password of a database. */
export const forMcp = (secrets: string) =>
  ['# Made by "pnpm stack" from .env.langfuse.local, for the MCP server only. Never commit or share it.', ...secrets.split(/\r?\n/).filter((line) => /^BRAIN_LANGFUSE_\w+=/.test(line)), ''].join('\n')

export type HostUser = { pid: string; name: string }

/**
 * The programs in what "lsof -F pc" prints that are on the host and not in a container. On a Mac a container shows up as Docker's own file
 * sharing. On Linux its processes are in the list like any other, and their cgroup says where they belong.
 */
export function onHost(lsof: string, cgroupOf: (pid: string) => string | undefined): HostUser[] {
  return [...lsof.matchAll(/^p(\d+)\nc(.*)$/gm)].map(([, pid, name]) => ({ pid, name }))
    .filter(({ pid, name }) => !/^com\.docke|^com\.apple\.Virt/.test(name) && !/(?:^|[/:])docker[-/][0-9a-f]{64}/m.test(cgroupOf(pid) ?? ''))
}

/** Undefined on a Mac, and for a program that has ended. */
export function cgroupOf(pid: string) {
  try {
    return readFileSync(`/proc/${pid}/cgroup`, 'utf8')
  } catch {
    return undefined
  }
}
