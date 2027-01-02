export type Limit = { kind: string; percentUsed: number; resetsAt?: string }

// The busy share of every core over the last second, in %, and the 1, 5 and 15 minute load averages
export type Cpu = { percent: number; load: number[] }

export type Power = { percent: number; state: string; throttled: boolean }

// One model loop's prompt cache (main, or a subagent by id), as its last request left it
export type Loop = {
  at: number // when that request started: the cache lifetime runs from here
  ttl: number // ms, from the request's ephemeral_1h/5m split; 0 until a write names one
  ctx: number // prompt tokens the request carried (input + cache read + cache write)
  read: number
  write: number
  done: boolean // its turn completed (a subagent finished)
}

export type Cache = {
  loops: Record<string, Loop> // key: 'main' or the agent id
  labels: Record<string, string> // agent id: the spawn's short description
  hits: number[] // main's cache read share of each request's prompt, in %
  misses: number // main requests after a >5 min gap whose cache had lapsed
  rewritten: number // tokens those misses wrote again
  agentMisses: number // the same for subagents (mostly a long wait on a tool)
  agentRewritten: number
}

export type Samples = {
  mem: number | null // memory in use, in %; null until vm_stat answers
  cpu: Cpu | null // null until iostat answers
  rx: number[]
  tx: number[]
  memUsedGb: number
  memTotalGb: number
  tokens: number[]
  window: number // tokens at which Claude Code compacts; the model's window with auto-compact off
  tps: number[]
  limits: Limit[]
  costUsd: number
  startedAt: number
  now: number
  running: number
  power: Power | null
  attn: string[]
  prompt: string
  sessions: number
  busy: number
  peerRunning: number
  cache: Cache
}

// What each session's sysmon publishes for the others, in ~/.claude/sysmon/<sessionId>.json
export type Beat = { at: number; running: number; attn: string[]; prompt: string }

declare module 'claude-code' {
  interface PluginState {
    sysmon: { samples: Shaped<Samples>; clawd: number }
  }
}
