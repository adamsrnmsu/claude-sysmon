import { atom, read, update } from 'claude-code'
import type { AgentInfo, EngineInterface, Register, TurnUsage } from 'claude-code'

import type { Beat, Cache, Cpu, Limit, Loop, Power, Samples } from '../types'
import { clawd, clawdHeight, clawdRows, FPS, type Show } from './clawd'
import { AMBER, BLUE, CLAY, CYAN, DIM, GREEN, MAGENTA, MOSS, ORANGE, RED } from './colors'
import { HOLIDAYS, type Holiday, holidayOf } from './holidays'

const PANE = 'sysmon'
const KEEP = 600 // samples a graph keeps: two a column, so enough to fill 300 columns
const ROWS = 4 // most text rows per graph; each braille cell is 4 dots tall
const SHORT = 0.85 // how tall RX, TX and TPS are drawn next to the other graphs, before rounding to whole rows
const PAPER = '#101010' // the pane's own ground where the theme may be light, since neon on white is unreadable
const MAIN = 'main'
const FIVE = 5 * 60_000
const HOUR = 60 * 60_000
const STALE = 30 * 60_000 // the tile of an agent not heard from this long leaves
const AGENTS = 200 // how many agents the cache record holds, those heard from last
const FRESH = 20_000 // how long a heartbeat counts, and a reading whose source fails
const AGAIN = 5_000 // how long after iostat ends it is started again
const GONE = 10 * 60_000 // a finished agent's tile stays this long after its cache went cold
const EMPTY_CACHE: Cache = { loops: {}, labels: {}, hits: [], misses: 0, rewritten: 0, agentMisses: 0, agentRewritten: 0 }
const EMPTY: Samples = {
  mem: null, cpu: null, rx: [], tx: [], memUsedGb: 0, memTotalGb: 0, tokens: [], window: 0,
  tps: [], limits: [], costUsd: 0, startedAt: 0, now: 0, running: 0, power: null, attn: [], prompt: '',
  sessions: 0, busy: 0, peerRunning: 0, cache: EMPTY_CACHE,
}
// Change the tag when a field of Samples changes: what an earlier version stored outlives a reload
const samples = atom({ plugin: 'sysmon', key: 'samples' } as const, EMPTY, { shape: 'samples-1' })
// When Clawd was last redrawn on its own, between the seconds (ms)
const clawdAt = atom({ plugin: 'sysmon', key: 'clawd' } as const, 0)
const LIMIT_LABEL: Record<string, string> = { five_hour: '5H ', seven_day: '7D ', spend_limit: '$$ ' }
// The engine's notification types that mean the session sits waiting on the person
const WAITING = new Set(['permission_prompt', 'idle_prompt', 'elicitation_dialog'])

// What Activity Monitor's "Memory Used" is made of: app memory, wired and compressed. App memory is the
// anonymous pages (meminfo(1)) without the purgeable ones, which the system can drop; "active" pages would count
// file caches and miss the memory of idle apps.
export const parseVmStat = (out: string) => {
  const pageSize = Number(/page size of (\d+)/.exec(out)?.[1] ?? 4096)
  const pages = (label: string) => Number(new RegExp(`${label}:\\s+(\\d+)`).exec(out)?.[1] ?? 0)
  return (pages('Anonymous pages') - pages('Pages purgeable') + pages('Pages wired down') + pages('Pages occupied by compressor')) * pageSize
}

// Follows a running iostat: answers the readings that a piece of its output completes, a row (us sy id 1m 5m 15m)
// for each second.
export const iostatReader = () => {
  let rest = ''
  let isFirst = true // the first row is the average since boot
  return (text: string): Cpu[] => {
    const lines = (rest + text).split('\n')
    rest = lines.pop()!
    return lines.flatMap(line => {
      const f = line.trim().split(/\s+/).map(Number)
      if (f.length !== 6 || !f.every(Number.isFinite)) return [] // its header, which comes back every 20 rows
      const isSinceBoot = isFirst
      isFirst = false
      // A disk that comes or goes forces a row early, and one over no time at all reads 0 0 0
      return isSinceBoot || f[0]! + f[1]! + f[2]! === 0 ? [] : [{ percent: 100 - f[2]!, load: f.slice(3) }]
    })
  }
}

// Total bytes in/out across every non-loopback interface (one <Link#> row each)
export const parseNetstat = (out: string) => {
  let rx = 0
  let tx = 0
  for (const line of out.split('\n')) {
    const f = line.trim().split(/\s+/)
    if (!f[2]?.startsWith('<Link#') || f[0]?.startsWith('lo')) continue
    // Link rows with no MAC have one column fewer; count from the end
    rx += Number(f[f.length - 5]) || 0
    tx += Number(f[f.length - 2]) || 0
  }
  return { rx, tx }
}

// `pmset -g batt` and `pmset -g therm`; null on a Mac with no battery
export const parsePmset = (batt: string, therm: string): Power | null => {
  const m = /(\d+)%;\s*([^;]+);/.exec(batt)
  if (!m) return null
  const speed = Number(/CPU_Speed_Limit\s*=\s*(\d+)/.exec(therm)?.[1] ?? 100)
  // "No thermal warning level has been recorded" carries no digit, so it never matches
  const level = Number(/(?:thermal|performance) warning level[^\d\n]*(\d+)/i.exec(therm)?.[1] ?? 0)
  return { percent: Number(m[1]), state: m[2]!.trim(), throttled: speed < 100 || level > 0 }
}

// Braille line chart: 2 samples per cell, consecutive points joined vertically
export const braille = (values: number[], max: number, rows: number, cols: number) => {
  const h = rows * 4
  const cells = Array.from({ length: rows }, () => new Array<number>(cols).fill(0))
  const pts = values.slice(-cols * 2)
  const offset = cols * 2 - pts.length // right-align so the newest sample is at the edge
  const BITS = [[0x01, 0x02, 0x04, 0x40], [0x08, 0x10, 0x20, 0x80]] as const
  let prev: number | undefined
  pts.forEach((v, i) => {
    const y = Math.round((Math.min(v, max) / (max || 1)) * (h - 1))
    const lo = Math.min(prev ?? y, y)
    const hi = Math.max(prev ?? y, y)
    const x = i + offset
    for (let d = lo; d <= hi; d++) {
      const top = h - 1 - d
      const row = cells[Math.floor(top / 4)]
      if (row) row[Math.floor(x / 2)]! |= BITS[x % 2]![top % 4]!
    }
    prev = y
  })
  return cells.map(row => row.map(b => String.fromCharCode(0x2800 + b)).join(''))
}

// ▼ under each turn whose context fell by 30% or more (a compaction; a /clear starts the graph over), aligned with braille()
export const drops = (values: number[], cols: number) => {
  const pts = values.slice(-cols * 2)
  const offset = cols * 2 - pts.length
  const row = new Array<string>(cols).fill(' ')
  pts.forEach((v, i) => {
    if (i > 0 && v < pts[i - 1]! * 0.7) row[Math.floor((i + offset) / 2)] = '▼'
  })
  return row.join('')
}

export const bar = (pct: number, width: number) => {
  const n = Math.round((Math.min(Math.max(pct, 0), 100) / 100) * width)
  return '▓'.repeat(n) + '░'.repeat(width - n)
}

const EIGHTHS = ' ▁▂▃▄▅▆▇█'

// The requests that the hit bar shows: as many as fit, without the first, which had no cache to hit yet
const hitsShown = (hits: number[], cols: number) => hits.slice(1).slice(-cols)

// The cache hits of the latest requests (%) as one row of colored runs, the newest at the right edge: a column each,
// green up to the share that the cache served and red above it
export const hitBar = (hits: number[], cols: number) => {
  const shown = hitsShown(hits, cols)
  const runs: { text: string; color: string; on?: string }[] = [{ text: ' '.repeat(cols - shown.length), color: MOSS }]
  for (const hit of shown) {
    const served = Math.round(hit / 12.5)
    const column = served === 8 ? { text: '█', color: MOSS } : served ? { text: EIGHTHS[served]!, color: MOSS, on: RED } : { text: '█', color: RED }
    const run = runs[runs.length - 1]!
    if (run.color === column.color && run.on === column.on) run.text += column.text
    else runs.push(column)
  }
  return runs.filter(run => run.text)
}

export const dur = (ms: number) => {
  const m = Math.max(0, Math.round(ms / 60000))
  return m >= 1440 ? `${Math.floor(m / 1440)}d${Math.floor((m % 1440) / 60)}h`
    : m >= 60 ? `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}m`
    : `${m}m`
}

// RX, TX and TPS next to a graph of `rows`: a little shorter, never gone before it
export const shortRows = (rows: number) => Math.round(rows * SHORT)

// Braille rows of a full-height graph: the most, 0 (the readout alone) to ROWS, that fit beside the text
// rows, each graph with a row for its label. No room given (0): full height.
export const graphRows = (room: number, text: number, short: number, tall: number) => {
  let rows = ROWS
  while (room > 0 && rows > 0 && text + short * (shortRows(rows) + 1) + tall * (rows + 1) > room) rows--
  return rows
}

export const kTok = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n))

export const rate = (bps: number) =>
  bps >= 1 << 20 ? `${(bps / (1 << 20)).toFixed(1)} MB/s`
  : bps >= 1 << 10 ? `${(bps / (1 << 10)).toFixed(1)} KB/s`
  : `${Math.round(bps)} B/s`

// How terminals measure text: by what a person sees as one character, which may be several code points.
// Emoji, flags included, take two cells; so do CJK, Hangul and fullwidth forms. Marks and joiners take none.
const SEGMENTS = new Intl.Segmenter()
const charsOf = (text: string) => Array.from(SEGMENTS.segment(text), s => s.segment)
const EMOJI = /\p{Emoji_Presentation}|\p{Regional_Indicator}|\ufe0f/u
const WIDE = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6\u{20000}-\u{3fffd}]/u
const NONE = /[\p{Mn}\p{Me}\p{Cf}\u1160-\u11ff]/u
const widthOf = (char: string) =>
  EMOJI.test(char) ? 2 : [...char].reduce((cells, ch) => cells + (NONE.test(ch) ? 0 : WIDE.test(ch) ? 2 : 1), 0)

// Terminal escape sequences: colors and the like, and links or titles
// biome-ignore lint/suspicious/noControlCharactersInRegex: they are what it looks for
const ESCAPE = /\u001b(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001b]*(?:\u0007|\u001b\\)?)/g

// Text from outside on one row. The engine refuses the whole pane over a single control character.
const oneLine = (text: string) => text.replace(ESCAPE, '').replace(/[\s\p{Cc}]+/gu, ' ')

// Text padded to `cells` terminal cells
const pad = (text: string, cells: number) =>
  text + ' '.repeat(Math.max(0, cells - charsOf(text).reduce((used, char) => used + widthOf(char), 0)))

// Text cut or padded to exactly `cells` terminal cells
export const fit = (text: string, cells: number) => {
  let out = ''
  let used = 0
  for (const char of charsOf(oneLine(text))) {
    used += widthOf(char)
    if (used > cells) break
    out += char
  }
  return pad(out, cells)
}

const last = (xs: number[]) => xs[xs.length - 1] ?? 0

// m:ss, or h:mm:ss from an hour, of a duration that is not negative
export const clock = (ms: number) => {
  const t = Math.floor(ms / 1000)
  const h = Math.floor(t / 3600)
  const m = Math.floor((t % 3600) / 60)
  const ss = String(t % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
}

// A request's cache lifetime, from how its writes were split; a request that wrote nothing keeps the last one seen
export const ttlOf = (u: TurnUsage, prev = 0) =>
  Number(u.ephemeral_1h_input_tokens) > 0 ? HOUR : Number(u.ephemeral_5m_input_tokens) > 0 ? FIVE : prev

// A request going out: its loop's clock restarts now, while the response streams (the request already
// refreshed the cache at its start). Answers when the request before it started, for cacheStep's gap test.
export const cacheSend = (s: Samples, agentId: string | undefined, at: number) => {
  const key = agentId || MAIN
  const prev = s.cache.loops[key]
  const loop: Loop = { ttl: 0, ctx: 0, read: 0, write: 0, ...prev, at, done: false }
  return { since: prev?.at, next: { ...s, cache: { ...s.cache, loops: { ...s.cache.loops, [key]: loop } } } }
}

// One model request's usage into the cache record. The lifetime runs from the request's start, and only a
// request that reads the cache restarts it; one more than 5 minutes after the last (started at `since`) that
// reads under half of the last prompt found the entry gone and wrote it again: a rebuild on the pause bill.
export const cacheStep = (s: Samples, agentId: string | undefined, at: number, u: TurnUsage, since?: number): Samples => {
  const key = agentId || MAIN
  const c = s.cache
  const prev = c.loops[key]
  const ctx = u.input_tokens + u.cache_read_input_tokens + u.cache_creation_input_tokens
  const rebuilt = prev !== undefined && since !== undefined && at - since > FIVE && u.cache_read_input_tokens < prev.ctx / 2
  const loop: Loop = { at, ttl: ttlOf(u, prev?.ttl), ctx, read: u.cache_read_input_tokens, write: u.cache_creation_input_tokens, done: false }
  // Bounded by count, not by age: an agent that comes back after an hour is the one whose rebuild costs
  const all = Object.entries({ ...c.loops, [key]: loop })
  const agents = all.filter(([k]) => k !== MAIN).sort(([, a], [, b]) => b.at - a.at).slice(0, AGENTS)
  const loops = Object.fromEntries([...all.filter(([k]) => k === MAIN), ...agents])
  return {
    ...s,
    cache: key === MAIN
      ? { ...c, loops, hits: [...c.hits, (u.cache_read_input_tokens / Math.max(ctx, 1)) * 100].slice(-KEEP),
        misses: c.misses + Number(rebuilt), rewritten: c.rewritten + Number(rebuilt) * u.cache_creation_input_tokens }
      : { ...c, loops, agentMisses: c.agentMisses + Number(rebuilt), agentRewritten: c.agentRewritten + Number(rebuilt) * u.cache_creation_input_tokens },
  }
}

export type Fuse = { state: string; glyph: string; color: string; left: number; ttl: number }

// Where a loop's cache stands now. A running agent's clock runs while it waits on a tool: under a minute
// left is LOW, run out is BURN (its next request rebuilds). A finished agent going cold costs nothing.
// Cold is blue, main's and an agent's alike.
// Main with no lifetime seen yet (no request has named one) has no countdown.
export const fuse = (l: Loop, now: number, isMain = false): Fuse => {
  const ttl = l.ttl || (isMain ? 0 : FIVE)
  const left = ttl - (now - l.at)
  if (!ttl) return { state: 'SEEN', glyph: '·', color: DIM, left, ttl }
  if (!isMain && !l.done) {
    return left > 60_000 ? { state: 'RUN', glyph: '▸', color: CYAN, left, ttl }
      : left > 0 ? { state: 'LOW', glyph: '◐', color: AMBER, left, ttl }
      : { state: 'BURN', glyph: '✗', color: MAGENTA, left, ttl }
  }
  return left > ttl / 5 ? { state: 'WARM', glyph: '●', color: GREEN, left, ttl }
    : left > 0 ? { state: 'COOL', glyph: '◐', color: AMBER, left, ttl }
    : { state: 'COLD', glyph: '○', color: BLUE, left, ttl }
}

// Time left on a fuse, or how long past it, signed
export const signed = (left: number) => (left < 0 ? `-${clock(-left)}` : clock(left))

const TILE = 20
// Subagent fuses as tiles, most urgent first and the cold ones last; 2 text rows each. A finished agent
// leaves 10 minutes after its cache went cold, any other after half an hour without a request.
export const tiles = (c: Cache, now: number, cols: number, maxRows = 3) => {
  const shown = Object.entries(c.loops)
    .filter(([k, l]) => k !== MAIN && now - l.at < STALE)
    .map(([k, l]) => ({ label: c.labels[k] || k.slice(0, 8), f: fuse(l, now) }))
    .filter(t => t.f.state !== 'COLD' || t.f.left > -GONE)
    .sort((a, b) => Number(a.f.state === 'COLD') - Number(b.f.state === 'COLD') || a.f.left - b.f.left)
  const per = Math.max(1, Math.floor((cols + 1) / (TILE + 1)))
  const drawn = shown.slice(0, per * maxRows)
  const lines: { text: string; color: string }[][] = []
  for (let i = 0; i < drawn.length; i += per) {
    const row = drawn.slice(i, i + per)
    // A gap follows each tile but the row's last, where it would overflow the pane
    const line = (text: (t: (typeof row)[number]) => string) =>
      lines.push(row.map((t, n) => ({ text: n < row.length - 1 ? pad(text(t), TILE + 1) : text(t), color: t.f.color })))
    line(t => `${fit(t.label, 13)} ${t.f.glyph} ${t.f.state}`)
    line(t => `${bar((t.f.left / t.f.ttl) * 100, 12)} ${signed(t.f.left)}`)
  }
  return {
    lines, total: shown.length, hidden: shown.length - drawn.length,
    count: (...states: string[]) => shown.filter(t => states.includes(t.f.state)).length,
  }
}

// Every reading past its red line, by key: the pane draws these red and the tick notifies on new ones
export const alarms = (s: Samples) => [
  ...(s.mem !== null && s.mem >= 90 ? ['MEM'] : []),
  ...(s.window && last(s.tokens) / s.window >= 0.85 ? ['TOK'] : []),
  ...s.limits.filter(l => l.percentUsed >= 90).map(l => l.kind),
  // Throttled at a full charge (on AC) is drawn blue, not red
  ...(s.power && ((s.power.throttled && s.power.percent < 100) || (s.power.percent <= 15 && s.power.state === 'discharging')) ? ['PWR'] : []),
]

// Whether a red reading is there to have recovered. Those of the machine and the account can go missing for a
// moment, as after a /clear, and are no less red for it; the context really does start over.
const isKnown = (s: Samples, key: string) =>
  key === 'MEM' ? s.mem !== null : key === 'PWR' ? s.power !== null : key === 'TOK' || s.limits.some(l => l.kind === key)

const limitsOf = (limits: readonly Limit[]): Limit[] => limits.map(({ kind, percentUsed, resetsAt }) => ({ kind, percentUsed, resetsAt }))

// A command's output, empty where it is missing or fails, so one absent tool leaves the other readings standing
const output = ($: EngineInterface, argv: string[]) => $.process.run(argv).then(r => r.stdout, () => '')

// Whether a waiting agent waits on the person, for a plan's approval. The engine says `waiting` too of an agent
// held by a subagent of its own, or by a background command, in which case its turn is over.
const needsPerson = (a: AgentInfo, agents: readonly AgentInfo[]) =>
  a.status === 'waiting' && a.taskStatus !== 'completed'
  && !agents.some(c => c.parentId === a.id && (c.status === 'running' || c.status === 'pending' || c.status === 'waiting'))

// A reader that runs once at a time: a tick that finds it still waiting on its command leaves it be
const single = (read: () => Promise<void>) => {
  let isRunning = false
  return async () => {
    if (isRunning) return
    isRunning = true
    try {
      await read()
    } finally {
      isRunning = false
    }
  }
}

// A reading that outlasts a short failure of its source, which reads as undefined
const lasting = <T,>() => {
  let kept: { value: T; at: number } | undefined
  return (value: T | undefined, now: number) => {
    if (value !== undefined) kept = { value, at: now }
    return kept && now - kept.at <= FRESH ? kept.value : undefined
  }
}

// Background jobs blocked on the person or failed. Reads Claude Code's own job
// files, which are not a documented interface and may change shape.
const jobAttention = async ($: EngineInterface) => {
  const dir = `${await $.env.get('HOME')}/.claude/jobs`
  const out: string[] = []
  for (const d of await $.fs.list(dir)) {
    if (d.kind !== 'dir') continue
    try {
      const j = JSON.parse(await $.fs.read(`${dir}/${d.name}/state.json`))
      if (j.state === 'blocked' || j.state === 'failed') out.push(`job ${j.state} :: ${j.name ?? d.name} :: ${j.detail ?? ''}`)
    } catch {} // no state file yet, or read mid-write; the next pass sees it
  }
  return out
}

// Every live session on the machine: Claude Code's registry (one file per process; undocumented)
// joined with the heartbeat each session's sysmon writes, which carries what the registry lacks
export const peers = async ($: EngineInterface, home: string, me: string, now: number) => {
  const reg = `${home}/.claude/sessions`
  const sessions: { pid: number; sessionId: string; name?: string; status?: string }[] = []
  for (const f of await $.fs.list(reg)) {
    if (!f.name.endsWith('.json')) continue
    try {
      const s = JSON.parse(await $.fs.read(`${reg}/${f.name}`))
      if (s?.pid > 0) sessions.push(s)
    } catch {} // read mid-write; the next pass sees it
  }
  // A crashed process leaves its file behind: keep the sessions whose pid still runs. Signal 0 sends nothing and
  // only checks the pid (kill(2)); those that are gone are named on stderr. ps would read every process on the
  // machine as soon as it is asked about two.
  const pids = sessions.map(s => String(s.pid))
  const gone = new Set(pids.length ? (await $.process.run(['kill', '-0', ...pids])).stderr.match(/\d+/g) : [])
  const live = sessions.filter(s => !gone.has(String(s.pid)))
  let running = 0
  const attn: string[] = []
  for (const s of live) {
    if (s.sessionId === me) continue
    try {
      const b: Beat = JSON.parse(await $.fs.read(`${home}/.claude/sysmon/${s.sessionId}.json`))
      if (now - b.at > FRESH) continue // its sysmon stopped, or is a version without heartbeats
      const name = s.name ?? s.sessionId.slice(0, 8)
      running += b.running
      if (b.prompt) attn.push(`session ${name} :: ${b.prompt}`)
      attn.push(...b.attn.map(line => `${line} @ ${name}`))
    } catch {} // no sysmon heartbeat from that session
  }
  return { sessions: live.length, busy: live.filter(s => s.status === 'busy').length, running, attn }
}

let hot = new Set<string>()
let latest = EMPTY // the samples as last written
let isStill = false // the person asked for reduced motion
let tryOn: Holiday | undefined // the costume that the person asked to see
let stage: { cols: number; isWaiting: boolean; at: number } | undefined // where Clawd was last drawn, in a terminal

const showAt = (at: number): Show => ({ at, isStill, holiday: tryOn ?? holidayOf(at) })

// Every write goes through here, so a reading that crosses its red line notifies once, whatever wrote it
const put = async ($: EngineInterface, fn: (s: Samples) => Samples): Promise<Samples> => {
  let next = EMPTY
  await update($, samples, s => (next = fn(s)))
  latest = next
  const now = alarms(next)
  const fresh = now.filter(k => !hot.has(k))
  hot = new Set([...now, ...[...hot].filter(k => !isKnown(next, k))])
  if (fresh.length) void $.ui.notify(`${fresh.map(k => LIMIT_LABEL[k]?.trim() ?? k).join(', ')} in the red`, { title: 'SYSMON' }).catch(() => undefined)
  return next
}

// At least a millisecond, so nothing divides by zero
const secondsSince = (from: number, to: number) => Math.max((to - from) / 1000, 0.001)

const openPane = async ($: EngineInterface, title: string) => {
  // Only a theme named dark is surely dark: `auto` may follow a light terminal, a custom one may have a light base
  const theme = (await $.config.list().catch(() => [])).find(row => row.key === 'theme')?.value
  return $.ui.open({ id: PANE, title, ...(String(theme).startsWith('dark') ? {} : { backgroundColor: PAPER }) })
}

export const register: Register = on => {
  let prevNet: { rx: number; tx: number; at: number } | undefined
  let prevAt = 0 // the last sample's time
  let chars = 0 // streamed text and thinking since the last sample
  let title = '>_ SYSMON'
  let home = ''

  const beat = (sessionId: string) => `${home}/.claude/sysmon/${sessionId}.json`

  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'sysmon', description: 'Open the live system, network and token graphs', argumentHint: '[holiday]', immediate: true })
    title = `>_ SYSMON :: ${(await output($, ['hostname', '-s'])).split('\n')[0]!.trim() || 'localhost'}`
    void openPane($, title).catch(() => undefined)
    home = (await $.env.get('HOME').catch(() => undefined)) ?? ''

    // A /clear or a resume empties $.state and raises no session.start, so the slow pass reads these again
    const account = async () => {
      const usage = await $.session.usage().catch(() => undefined)
      if (usage) await put($, s => ({ ...s, startedAt: usage.startedAt, limits: limitsOf(usage.rateLimits), costUsd: usage.cost?.usd ?? s.costUsd }))
    }
    await account()

    const total = Number(await output($, ['sysctl', '-n', 'hw.memsize']))
    // Each command on its own, so one that stalls holds up neither the others nor the pane's clock
    const readMemory = single(async () => {
      const used = parseVmStat(await output($, ['vm_stat']))
      if (used && total) await put($, s => ({ ...s, mem: (used / total) * 100, memUsedGb: used / 2 ** 30, memTotalGb: total / 2 ** 30 }))
    })
    const readNetwork = single(async () => {
      // -n: without it netstat asks DNS for the name of every address, which stalls while the network is down
      const out = await output($, ['netstat', '-ibn'])
      if (!out) return // no reading, no point: a zero would draw a dip that was not there
      const cur = { ...parseNetstat(out), at: await $.clock.now() }
      const prev = prevNet
      prevNet = cur
      // A counter that went backwards (interface reset) reads as 0, not a negative spike
      const speed = (way: 'rx' | 'tx') => (prev ? Math.max(cur[way] - prev[way], 0) / secondsSince(prev.at, cur.at) : 0)
      await put($, s => ({ ...s, rx: [...s.rx, speed('rx')].slice(-KEEP), tx: [...s.tx, speed('tx')].slice(-KEEP) }))
    })
    // One iostat for the session: started for each reading, it would watch every other second only. It ends with the
    // module. -d -C -U: the CPU and the load without the terminal's columns; -n 0: no disks.
    let cpuAt = 0
    const watchCpu = async () => {
      const read = iostatReader()
      for await (const { stream, text } of $.process.spawn({ argv: ['iostat', '-d', '-C', '-U', '-n', '0', '-w', '1'] })) {
        const cpu = stream === 'stdout' ? read(text).pop() : undefined
        if (!cpu) continue
        cpuAt = await $.clock.now()
        await put($, s => ({ ...s, cpu }))
      }
    }
    void (async () => {
      for (;;) {
        await watchCpu().catch(() => undefined)
        await $.clock.sleep(AGAIN)
      }
    })().catch(() => undefined)
    const second = async () => {
      const now = await $.clock.now()
      const tps = prevAt ? chars / 4 / secondsSince(prevAt, now) : 0 // ponytail: ~4 chars a token; the stop chunk's usage is exact but lands once per step
      chars = 0
      prevAt = now
      await put($, s => ({ ...s, tps: [...s.tps, tps].slice(-KEEP), now, cpu: now - cpuAt > FRESH ? null : s.cpu }))
    }
    // undefined where pmset fails, null on a Mac without a battery, which is not asked about the thermal state: that
    // shows on the battery's row only
    let isThrottled = false
    const readPower = async () => {
      const batt = await output($, ['pmset', '-g', 'batt'])
      const power = parsePmset(batt, '')
      if (!power) return batt ? null : undefined
      const therm = await output($, ['pmset', '-g', 'therm'])
      if (therm) isThrottled = parsePmset(batt, therm)!.throttled
      return { ...power, throttled: isThrottled }
    }
    const lastPower = lasting<Power | null>()
    const lastPeers = lasting<Awaited<ReturnType<typeof peers>>>()
    // Slower sources, each on its own so one failing leaves the others standing
    const slow = async () => {
      const now = await $.clock.now()
      const me = await $.session.id().catch(() => '') // a /clear moves the session to another id
      await account()
      isStill = (await $.config.list().catch(() => [])).find(row => row.key === 'reduceMotion')?.value === true
      const [power, agents, jobs, found] = await Promise.all([
        readPower(),
        $.agent.list().catch((): AgentInfo[] => []),
        jobAttention($).catch((): string[] => []),
        home ? peers($, home, me, now).catch(() => undefined) : undefined,
      ])
      const others = lastPeers(found, now)
      const running = agents.filter(a => a.status === 'running' || a.status === 'pending').length
      const mine = agents.filter(a => needsPerson(a, agents) || a.status === 'failed')
        .map(a => `agent ${a.status} :: ${a.name ?? a.description}`)
      const s = await put($, s => ({
        ...s,
        power: lastPower(power, now) ?? null,
        running,
        sessions: others?.sessions ?? 0,
        busy: others?.busy ?? 0,
        peerRunning: others?.running ?? 0,
        attn: [...mine, ...(others?.attn ?? []), ...jobs],
      }))
      const out: Beat = { at: now, running, attn: mine, prompt: s.prompt }
      if (home && me) void $.fs.write(beat(me), JSON.stringify(out)).catch(() => undefined)
    }
    // Clawd moves faster than the pane's second: redrawn when its next frame differs, while somebody can see it
    let shown = ''
    const animate = single(async () => {
      const at = await $.clock.now()
      if (!stage || at - stage.at > 2000) return
      const look = JSON.stringify(clawd(latest, stage.isWaiting, stage.cols, showAt(at)))
      if (look === shown) return
      shown = look
      await update($, clawdAt, () => at)
    })
    $.clock.every(1000 / FPS, () => void animate().catch(() => undefined))
    let tick = 0
    $.clock.every(1000, () => {
      // ponytail: a failed reading is skipped silently; surface via $.ui.status if it matters
      for (const read of [readMemory, readNetwork, second]) void read().catch(() => undefined)
      if (tick++ % 5 === 0) void slow().catch(() => undefined)
    })

    return next(e)
  })

  // A clean exit takes its heartbeat with it; a crash leaves one that goes stale in 20s
  on('session.end', async ($, e, next) => {
    if (home) await output($, ['rm', '-f', beat(e.sessionId)])
    return next(e)
  }).catch(($, e, next) => next(e))

  // Rate-limit windows and cost, pushed by the engine whenever they move
  on('session.measure', async ($, e, next) => {
    await put($, s => ({
      ...s,
      limits: limitsOf(e.rateLimits),
      costUsd: e.cost?.usd ?? s.costUsd,
    }))
    return next(e)
  }).catch(($, e, next) => next(e))

  // Count what the model streams (every loop's) for the tok/s graph; the chunks pass through untouched.
  // Each response's usage feeds the cache record of its loop, timed from the request's start.
  on('turn.step', async function* ($, e, next) {
    const at = await $.clock.now()
    let since: number | undefined
    await put($, s => {
      const sent = cacheSend(s, e.agentId, at)
      since = sent.since
      return sent.next
    }).catch(() => undefined)
    const stream = next(e)
    for await (const c of stream) {
      if (c.kind === 'text' || c.kind === 'thinking') chars += c.text.length
      yield c
    }
    const result = await stream.result
    const usage = result.usage
    if (usage) await put($, s => cacheStep(s, e.agentId, at, usage, since)).catch(() => undefined)
    return result
  })

  // A subagent's name for its fuse tile: the spawn's short description (a workflow agent's too)
  on('agent.spawn', async ($, e, next) => {
    const r = await next(e)
    const id = r.deny === undefined ? r.agentId : undefined
    // ponytail: the last 200 names kept; enough for any run on screen
    if (id) await put($, s => ({ ...s, cache: { ...s.cache, labels: Object.fromEntries(Object.entries({ ...s.cache.labels, [id]: e.description }).slice(-AGENTS)) } }))
    return r
  }).catch(($, e, next) => next(e))

  // This session waiting on the person: a permission prompt, or idle at the prompt
  on('classic.Notification', async ($, e, next) => {
    if (WAITING.has(e.notification_type)) await put($, s => ({ ...s, prompt: e.message }))
    return next(e)
  }).catch(($, e, next) => next(e))

  // Answered: the session waits no longer, though its turn may run on for long
  on('session.state', async ($, e, next) => {
    if (e.status !== 'waiting') await put($, s => (s.prompt ? { ...s, prompt: '' } : s))
    return next(e)
  }).catch(($, e, next) => next(e))

  on('prompt.submit', async ($, e, next) => {
    await put($, s => ({ ...s, prompt: '' }))
    return next(e)
  }).catch(($, e, next) => next(e))

  // Context tokens after each main-thread turn: watch the session fill and compactions drop it
  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    if (e.agentId === undefined) {
      // What fills up is the room before Claude Code compacts, often far less than the model's window; all of the
      // window where auto-compact is off. 'summary' estimates here, without a request.
      const { context } = await $.session.usage({ breakdown: 'summary' })
      const room = context.breakdown?.autoCompactThreshold ?? context.window
      await put($, s => ({
        ...s,
        tokens: [...s.tokens, context.tokens ?? 0].slice(-KEEP),
        window: room,
        prompt: '', // a turn that finished is no longer held on a permission prompt
      }))
    } else {
      const id = e.agentId
      await put($, s => (s.cache.loops[id] ? { ...s, cache: { ...s.cache, loops: { ...s.cache.loops, [id]: { ...s.cache.loops[id]!, done: true } } } } : s))
    }
    return done
  }).catch(($, e, next) => next(e))

  // With a holiday's name, Clawd tries its costume on, until the command runs without one
  on('command.run', { command: 'sysmon' }, async ($, e) => {
    const wanted = e.args.trim().toLowerCase()
    tryOn = HOLIDAYS.find(h => h === wanted)
    await openPane($, title)
    return {
      text: tryOn ? `Sysmon online. Clawd is dressed for ${tryOn}, until you run /sysmon again.`
        : wanted ? `Sysmon online. Clawd has no costume for that: try ${HOLIDAYS.join(', ')}.` : 'Sysmon online.',
    }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text } = $.ui.resolve(e)
    const s = await read($, samples)
    // The graphs and Clawd are made of characters, and the apps draw in a proportional face unless asked. The
    // terminal needs no asking, and a Claude Code from before the prop refuses the whole pane over it.
    const mono = e.surface === 'terminal' ? {} : { mono: true }
    const cols = Math.max(10, e.props.bodyColumns || 60)
    const peak = (xs: number[], floor: number) => Math.max(floor, ...xs.slice(-cols * 2))
    const hot = alarms(s)
    const tint = (key: string, color: string) => (hot.includes(key) ? RED : color)

    const row = (label: string, value: string, color: string) => (
      <Text wrap="truncate">
        <Text color={color} bold>{`▌${label} `}</Text>
        <Text color={color === RED || color === BLUE || color === CLAY ? color : GREEN}>{value}</Text>
      </Text>
    )

    if (!s.now) return <Text color={GREEN} dimColor>establishing uplink...</Text>

    const attn = [...(s.prompt ? [`this session :: ${s.prompt}`] : []), ...s.attn].map(oneLine)
    const shown = attn.length > 2 ? [attn[0]!, `+${attn.length - 2} more :: ${attn[1]}`] : attn
    const up = s.startedAt ? s.now - s.startedAt : 0
    const burn = up > 60_000 ? ` :: ~$${(s.costUsd / (up / 3_600_000)).toFixed(2)}/hr` : ''
    const ctxColor = tint('TOK', '#ffd000')
    const marks = drops(s.tokens, cols)
    const showMarks = s.tokens.length > 0 && marks.includes('▼')
    const room = e.props.scroll?.bodyRows ?? 0
    // The cache section: main's countdown, a row of counts and the subagents' fuse tiles, the pause bill
    const c = s.cache
    const mainLoop = c.loops[MAIN]
    const mf = mainLoop && fuse(mainLoop, s.now, true)
    const tl = tiles(c, s.now, cols)
    const billed = c.misses + c.agentMisses > 0
    const ttlTag = mf?.ttl === HOUR ? '1h' : mf?.ttl === FIVE ? '5m' : '?'
    const cacheRows = [
      ...(mf ? [
        row('CACHE', `${mf.glyph} ${mf.state} :: ${!mf.ttl ? `last ${clock(s.now - mainLoop.at)} ago` : mf.state === 'COLD' ? `cold ${clock(-mf.left)}` : `${clock(mf.left)} left`} :: ttl ${ttlTag} :: ${kTok(mainLoop.ctx)}`,
          mf.state === 'WARM' ? CYAN : mf.color),
        <Text color={mf.color} wrap="truncate">{bar(mf.ttl && (mf.left / mf.ttl) * 100, cols)}</Text>,
        ...(mf.state === 'COLD' ? [<Text color={BLUE} wrap="truncate">{`!! next turn rewrites ${kTok(mainLoop.ctx)} tok`}</Text>] : []),
      ] : []),
      ...(tl.total ? [
        row('SUB', `${tl.total} :: ${tl.count('RUN')} run · ${tl.count('LOW')} low · ${tl.count('BURN')} burn · ${tl.count('WARM', 'COOL')} warm${tl.hidden ? ` :: +${tl.hidden} more` : ''}`, MAGENTA),
        ...tl.lines.map(runs => <Text wrap="truncate">{runs.map(r => <Text color={r.color}>{r.text}</Text>)}</Text>),
      ] : []),
    ]
    const billRows = mf || billed ? [row('BILL', billed
      ? `main ${c.misses} (${kTok(c.rewritten)}) :: agents ${c.agentMisses} (${kTok(c.agentRewritten)}) :: rebuilt after a pause`
      : 'no rebuilds after a pause', billed ? RED : GREEN)] : []
    const requests = hitsShown(c.hits, cols)
    // Labelled from above, as CACHE is: under its countdown, this bar would read as one with it
    const hitRows = (loop: Loop) => {
      const missed = requests.length ? ` :: ${requests.filter(hit => hit < 50).length} of ${requests.length} missed` : ''
      const sizes = ` :: read ${kTok(loop.read)} · write ${kTok(loop.write)}`
      const value = `${last(c.hits).toFixed(1)}%${missed}`
      return [
        row('HIT', value + (!missed || '▌HIT '.length + value.length + sizes.length <= cols ? sizes : ''), GREEN),
        <Text wrap="truncate-start">{hitBar(c.hits, cols).map(r => <Text color={r.color} {...(r.on ? { backgroundColor: r.on } : {})}>{r.text}</Text>)}</Text>,
      ]
    }
    const tall = Number(s.tokens.length > 0) // TOK, next to the short RX, TX and TPS
    const head = 2 + s.limits.length + Number(!!s.power) + Number(s.mem !== null) + Number(!!s.cpu) + Number(showMarks) + cacheRows.length + 2 * Number(!!mainLoop) + billRows.length
    // Clawd's rows at the bottom, only where every graph still gets a row of its own; it says the
    // attention lines, which otherwise head the pane
    const height = clawdHeight(showAt(s.now))
    const pet = cols >= 24 && graphRows(room, head + height, 3, tall) > 0
    const rows = graphRows(room, head + (pet ? height : shown.length), 3, tall)
    // The apps redraw Clawd with the pane, once a second
    const isLive = pet && e.surface === 'terminal'
    const at = isLive ? Math.max(s.now, await read($, clawdAt)) : s.now
    if (isLive) stage = { cols, isWaiting: shown.length > 0, at }
    // The label reads as a caption under its braille. While the pane narrows, a row drawn for the old width
    // is cut at its oldest end: wrapped, it would double every graph's height until the redraw.
    const graph = (label: string, value: string, xs: number[], max: number, color: string, height: number, under?: string) => (
      <Box flexDirection="column">
        {braille(xs, max, height, cols).map(line => <Text color={color} wrap="truncate-start">{line}</Text>)}
        {under && <Text color={RED} wrap="truncate-start">{under}</Text>}
        {row(label, value, color)}
      </Box>
    )
    // The bar gives up its width first, so a narrow pane still shows the percentage
    const limit = ({ kind, percentUsed, resetsAt }: Limit) => {
      const label = LIMIT_LABEL[kind] ?? kind
      const tail = ` ${percentUsed}%${resetsAt ? ` :: resets ${dur(Date.parse(resetsAt) - s.now)}` : ''}`
      return row(label, bar(percentUsed, Math.min(20, Math.max(4, cols - label.length - 2 - tail.length))) + tail, tint(kind, '#00ffff'))
    }

    return (
      <Box flexDirection="column" {...mono}>
        {!pet && shown.map(line => row('ATTN', line, CLAY))}
        {row('UP ', `${dur(up)} :: ~$${s.costUsd.toFixed(2)}${burn}`, GREEN)}
        {row('AGT', `${s.running + s.peerRunning} running${s.sessions ? ` :: ${s.sessions} sessions, ${s.busy} busy` : ''}`, GREEN)}
        {s.limits.map(limit)}
        {s.power && row('PWR', `${s.power.percent}% ${s.power.state}${s.power.throttled ? ' :: THROTTLED' : ''}`, s.power.throttled && s.power.percent === 100 ? BLUE : tint('PWR', ORANGE))}
        {s.mem !== null && row('MEM', `${s.mem.toFixed(0)}% :: ${s.memUsedGb.toFixed(1)}/${s.memTotalGb.toFixed(0)} GB`, tint('MEM', GREEN))}
        {s.cpu && row('CPU', `${s.cpu.percent}% :: load ${s.cpu.load.map(n => n.toFixed(2)).join(' ')}`, GREEN)}
        {graph('RX ', `${rate(last(s.rx))} :: peak ${rate(peak(s.rx, 1024))}`, s.rx, peak(s.rx, 1024), '#00ffff', shortRows(rows))}
        {graph('TX ', `${rate(last(s.tx))} :: peak ${rate(peak(s.tx, 1024))}`, s.tx, peak(s.tx, 1024), '#ff00ff', shortRows(rows))}
        {graph('TPS', `~${Math.round(last(s.tps))} tok/s :: peak ~${Math.round(peak(s.tps, 10))}`, s.tps, peak(s.tps, 10), ORANGE, shortRows(rows))}
        {s.tokens.length > 0 &&
          graph('TOK', `${kTok(last(s.tokens))}/${kTok(s.window)} :: ${s.tokens.length} turns`, s.tokens, s.window, ctxColor, rows,
            showMarks ? marks : undefined)}
        {cacheRows}
        {mainLoop && hitRows(mainLoop)}
        {billRows}
        {pet && clawdRows(s, shown, cols, showAt(at)).map(runs => (
          <Text wrap="truncate">{runs.map(r => <Text color={r.color} {...(r.on ? { backgroundColor: r.on } : {})}>{r.text}</Text>)}</Text>
        ))}
      </Box>
    )
  })
}
