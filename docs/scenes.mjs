// The states the screenshots show: a pane size (rows: 0 or none for all the room it wants) and the sample
// data to draw there. No real machine or session is in here. The same numbers come out on every build, so
// CI can tell a stale screenshot from a fresh one.

const MIN = 60_000
const HOUR = 60 * MIN
const KB = 1024
const MB = 1024 * KB
const NOW = 7_500_002 * 240_000 // a multiple of 4 minutes, since what Clawd does runs off the clock

const last = xs => xs[xs.length - 1]

// Numbers from 0 to 1 that look random and never change
const dice = seed => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647

// Traffic: a low hum with a burst now and then that rises and falls away
const traffic = (seed, hum, burst) => {
  const roll = dice(seed)
  let level = 0
  return Array.from({ length: 140 }, () => {
    if (roll() < 0.06) level = burst * (0.3 + 0.7 * roll())
    level *= 0.55 + 0.3 * roll()
    return hum * (0.4 + roll()) + level
  })
}

// Output speed: streaming for a while, then a wait on a tool. `quiet`: the last samples are zero.
const speed = (seed, quiet) => {
  const roll = dice(seed)
  const xs = []
  while (xs.length < 140) {
    const pace = 35 + 50 * roll()
    for (let n = 6 + roll() * 16; n > 0; n--) xs.push(pace * (0.75 + 0.5 * roll()))
    for (let n = 3 + roll() * 9; n > 0; n--) xs.push(0)
  }
  return [...xs.slice(0, 140 - quiet), ...Array(quiet).fill(0)]
}

// Context tokens after each turn, compacted to a fifth when they pass `limit`
const context = (seed, turns, from, limit) => {
  const roll = dice(seed)
  let n = from
  return Array.from({ length: turns }, () => (n = n > limit ? n / 5 : n + 700 + 3600 * roll())).map(Math.round)
}

// Cache read share of each request: nothing at first, then nearly all, with a dip where a lot was new, a miss now
// and then, and at the end what main's last request read
const hits = (seed, n, loop) => {
  const roll = dice(seed)
  const xs = Array.from({ length: n - 1 }, (_, i) => (i === 0 ? 0 : i % 41 === 40 ? 6 : roll() < 0.07 ? 55 + 30 * roll() : 94 + 5.5 * roll()))
  return [...xs, (loop.read / loop.ctx) * 100]
}

const sample = (now, rest) => ({
  now, startedAt: now - 134 * MIN, costUsd: 6.42,
  mem: 61.3, memUsedGb: 19.6, memTotalGb: 32, cpu: { percent: 23, load: [3.12, 2.87, 2.54] },
  rx: traffic(11, 9 * KB, 2.6 * MB), tx: traffic(29, 4 * KB, 310 * KB), tps: speed(7, 6),
  tokens: [], window: 167_000,
  limits: [
    { kind: 'five_hour', percentUsed: 42, resetsAt: new Date(now + 108 * MIN).toISOString() },
    { kind: 'seven_day', percentUsed: 18, resetsAt: new Date(now + 99 * HOUR).toISOString() },
  ],
  power: { percent: 87, state: 'discharging', throttled: false },
  running: 0, sessions: 2, busy: 1, peerRunning: 0, attn: [], prompt: '',
  ...rest,
  cache: { loops: {}, labels: {}, hits: [], misses: 0, rewritten: 0, agentMisses: 0, agentRewritten: 0, ...rest.cache },
})

// Main's loop as its last request left it, `ago` ms back
const main = (now, tokens, ago, write) =>
  ({ at: now - ago, ttl: HOUR, ctx: last(tokens), read: last(tokens) - write, write, done: false })
const agent = (now, ago, ctx, done = false) => ({ at: now - ago, ttl: 5 * MIN, ctx, read: ctx - 900, write: 900, done })

const scene = (cols, rows, now, rest) => ({ cols, rows, sample: sample(now, rest) })

const pane = () => {
  const now = NOW + 35_000 // when Clawd wears the sunglasses
  const tokens = context(5, 104, 24_000, 158_000)
  const loop = main(now, tokens, 9 * MIN, 1_240)
  return scene(64, 0, now, { tokens, cache: { loops: { main: loop }, hits: hits(3, 118, loop) } })
}

const agents = () => {
  const now = NOW + 31_000
  const tokens = context(5, 61, 24_000, 158_000)
  const loop = main(now, tokens, 4 * MIN, 2_310)
  return scene(64, 31, now, {
    tokens, tps: speed(7, 0), running: 2, peerRunning: 1, sessions: 3, busy: 2,
    attn: ['agent waiting :: implement'],
    cache: {
      loops: {
        main: loop,
        a1: agent(now, 340_000, 48_200), a2: agent(now, 262_000, 31_900), a3: agent(now, 41_000, 22_400), a4: agent(now, 431_000, 18_700, true),
      },
      labels: { a1: 'implement', a2: 'review:spec', a3: 'fix tests', a4: 'explore' },
      hits: hits(3, 80, loop), agentMisses: 1, agentRewritten: 48_200,
    },
  })
}

const alarm = () => {
  const now = NOW + 46_750 // when Clawd dances
  const tokens = context(5, 54, 24_000, 158_000)
  const loop = main(now, tokens, 72 * MIN, 1_870)
  return scene(64, 0, now, {
    tokens, mem: 93.1, memUsedGb: 29.8, costUsd: 18.07, cpu: { percent: 88, load: [9.41, 7.2, 5.06] },
    limits: [
      { kind: 'five_hour', percentUsed: 94, resetsAt: new Date(now + 23 * MIN).toISOString() },
      { kind: 'seven_day', percentUsed: 57, resetsAt: new Date(now + 51 * HOUR).toISOString() },
    ],
    cache: { loops: { main: loop }, hits: hits(3, 70, loop), misses: 2, rewritten: 183_400, agentMisses: 3, agentRewritten: 96_100 },
  })
}

const narrow = () => scene(34, 15, NOW + 31_000, { tokens: context(5, 31, 24_000, 158_000) })

export const scenes = { pane: pane(), agents: agents(), alarm: alarm(), narrow: narrow() }
