import { expect, mock, test } from 'claude-code/testing'
import { ACTS, cellOf, clawd, clawdHeight, clawdRows, type Show } from '../hooks/clawd'
import { costumeOf, easter, HOLIDAYS, holidayOf, nightOf } from '../hooks/holidays'
import type { Samples } from '../types'

const CALM: Samples = {
  mem: 50, cpu: null, rx: [], tx: [], memUsedGb: 0, memTotalGb: 0, tokens: [], window: 0, tps: [0], limits: [], costUsd: 0, startedAt: 0, now: 0,
  running: 0, power: null, attn: [], prompt: '', sessions: 0, busy: 0, peerRunning: 0,
  cache: { loops: {}, labels: {}, hits: [], misses: 0, rewritten: 0, agentMisses: 0, agentRewritten: 0 },
}
const text = (rows: ReturnType<typeof clawdRows>) => rows.map(runs => runs.map(r => r.text).join(''))
const TURN = 11_000 // an act and the rest after it
const names = Object.keys(ACTS)

test('a cell shows its quarters in one color, or in two where they fill it', () => {
  const [a, b] = ['#111111', '#222222']
  expect(cellOf([undefined, undefined, undefined, undefined]).ch).toBe(' ')
  expect(cellOf([a, undefined, undefined, a])).toEqual({ ch: '▚', color: a })
  expect(cellOf([a, a, a, a])).toEqual({ ch: '█', color: a })
  expect(cellOf([a, a, b, b])).toEqual({ ch: '▄', color: b, on: a })
  expect(cellOf([a, b, a, a])).toEqual({ ch: '▝', color: b, on: a })
  // no way to show two colors and the pane's ground: the most used one takes the cell
  expect(cellOf([a, b, b, undefined])).toEqual({ ch: '▛', color: b })
})

test('every act moves, and every frame of it fits the same box', () => {
  expect(names.length).toBeGreaterThanOrEqual(10)
  for (const [i, name] of names.entries()) {
    const frames = Array.from({ length: 28 }, (_, f) => text(clawdRows(CALM, [], 0, { at: i * TURN + f * 250 })))
    expect([name, new Set(frames.flat().map(row => row.length))]).toEqual([name, new Set([24])])
    expect([name, new Set(frames.map(f => f.join('\n'))).size > 1]).toEqual([name, true])
    // one cell a character, whatever the terminal: blocks, ASCII and a few symbols
    expect([name, frames.flat().join('').replace(/[ -~▀-▟●♪♫✿]/g, '')]).toEqual([name, ''])
    for (const frame of frames) expect([name, frame.length]).toEqual([name, 4])
  }
})

test('Clawd performs more than it rests, each act in turn, and types while Claude writes', () => {
  const at = (ms: number, more: Partial<Samples> = {}, waiting = false, still = false) => clawd({ ...CALM, ...more }, waiting, 60, { at: ms, isStill: still })
  const isResting = (ms: number) => JSON.stringify(at(ms)) === JSON.stringify(at(ms, {}, false, true))
  const minute = Array.from({ length: 220 }, (_, i) => i * 250)
  expect(minute.filter(isResting).length).toBeLessThan(minute.length / 2)
  // a trip crosses the pane every 2 minutes, in the middle of some act, and never of the same one for good
  const seen = new Set<string>()
  for (let turn = 0; turn < 110; turn++) {
    const ms = turn * TURN + 3_000
    if (at(ms).x === 0 && !at(ms).dino) seen.add(names[turn % names.length]!)
  }
  expect([...seen].sort()).toEqual([...names].sort())
  // 4 frames a second, one hand and then the other
  const typing = [0, 250, 500, 750].map(ms => at(ms, { tps: [40] }).pose)
  expect(typing).toEqual(['keyLeft', 'keyRight', 'keyLeft', 'keyRight'])
  expect(text(clawdRows({ ...CALM, tps: [0.5] }, [], 60, { at: 0 }))[3]).toMatch(/^ {2}▐█▒{6}▌/)
  expect([0, 1000, 2000].map(ms => at(ms, { tps: [40] }).say)).toEqual(['.', '..', '...'])
  // something waits on the person: nothing but the message
  for (let ms = 1000; ms < 60_000; ms += 1750) expect(at(ms, { tps: [40] }, true).pose).toMatch(/^(idle|blink)$/)
  // reduced motion: no acts, no trips, no typing
  for (let ms = 1000; ms < 400_000; ms += 1750) {
    expect(at(ms, {}, false, true)).toEqual({ pose: at(ms, {}, false, true).pose, say: '', x: 0 })
    expect(at(ms, {}, false, true).pose).toMatch(/^(idle|blink)$/)
  }
  expect(at(5000, { tps: [40] }, false, true)).toMatchObject({ pose: 'idle', say: '...' })
})

test('the sunglasses come down onto the face and glint', () => {
  const start = names.indexOf('shades') * TURN
  const rows = (ms: number) => clawdRows(CALM, [], 60, { at: start + ms })
  expect(rows(0).flat().some(r => r.on)).toBe(false)
  expect(text(rows(1000))[0]).toMatch(/^ {4}▄{5} /) // over the head
  const worn = rows(2000)
  expect(worn[2]).toContainEqual({ text: '▀▀', color: '#00ffff', on: '#d97757' })
  expect(worn[1]!.find(r => r.text === '▄▄▄▄▄')).toMatchObject({ on: '#d97757' })
  expect([...Array(28).keys()].some(f => rows(f * 250)[2]!.some(r => r.color === '#f4f4f4'))).toBe(true)
})

test('each holiday comes when it should', () => {
  const on = (date: string, hour = 12) => holidayOf(new Date(`${date}T${String(hour).padStart(2, '0')}:00:00`).getTime()) // this computer's time
  const spans: [holiday: string, before: string, first: string, last: string, after: string][] = [
    ['valentines', '2027-02-13', '2027-02-14', '2027-02-14', '2027-02-15'],
    ['birthday', '2027-02-23', '2027-02-24', '2027-02-24', '2027-02-25'],
    ['easter', '2027-03-20', '2027-03-21', '2027-03-29', '2027-03-30'], // Sunday the 28th
    ['aprilfools', '2027-03-31', '2027-04-01', '2027-04-01', '2027-04-02'],
    ['maythe4th', '2027-05-03', '2027-05-04', '2027-05-04', '2027-05-05'],
    ['laborday', '2027-09-02', '2027-09-03', '2027-09-06', '2027-09-07'], // Monday the 6th
    ['pirate', '2027-09-18', '2027-09-19', '2027-09-19', '2027-09-20'],
    ['thanksgiving', '2027-11-21', '2027-11-22', '2027-11-28', '2027-11-29'], // Thursday the 25th
  ]
  for (const [holiday, before, first, last, after] of spans) {
    expect([holiday, on(before, 23), on(first, 0), on(last, 23), on(after, 0)]).toEqual([holiday, undefined, holiday, holiday, undefined])
  }
  // neighbors hand over at midnight
  const days: [date: string, holiday: string | undefined][] = [
    ['2027-03-13', undefined], ['2027-03-14', 'piday'], ['2027-03-15', 'stpatricks'], ['2027-03-17', 'stpatricks'], ['2027-03-18', undefined],
    ['2027-05-31', undefined], ['2027-06-01', 'pride'], ['2027-06-30', 'pride'], ['2027-07-01', 'july4'], ['2027-07-05', 'july4'], ['2027-07-06', undefined],
    ['2027-10-19', undefined], ['2027-10-20', 'halloween'], ['2027-10-31', 'halloween'], ['2027-11-01', 'dayofthedead'], ['2027-11-02', 'dayofthedead'], ['2027-11-03', undefined],
    ['2027-12-09', undefined], ['2027-12-10', 'christmas'], ['2026-12-30', 'christmas'], ['2026-12-31', 'newyear'], ['2027-01-01', 'newyear'], ['2027-01-02', 'christmas'],
    ['2027-01-06', 'christmas'], ['2027-01-07', undefined],
  ]
  for (const [date, holiday] of days) expect([date, on(date, 0), on(date, 17)]).toEqual([date, holiday, holiday])
  const everyone = new Set([...spans.map(([holiday]) => holiday), ...days.map(([, holiday]) => holiday), 'hanukkah'])
  for (const holiday of HOLIDAYS) expect([holiday, everyone.has(holiday)]).toEqual([holiday, true])
  // the ones that move: the first Monday, the fourth Thursday, and Easter as the churches publish it
  for (const date of ['2025-09-01', '2026-09-07', '2028-09-04', '2030-09-02']) expect([date, on(date)]).toEqual([date, 'laborday'])
  for (const date of ['2025-11-27', '2026-11-26', '2028-11-23', '2029-11-22']) expect([date, on(date)]).toEqual([date, 'thanksgiving'])
  const sunday = (year: number) => new Date(easter(year) * 86_400_000).toISOString().slice(5, 10)
  expect([1818, 1954, 2000, 2008, 2011, 2024, 2025, 2026, 2027, 2028, 2035, 2038].map(sunday)).toEqual(
    ['03-22', '04-18', '04-23', '03-23', '04-24', '03-31', '04-20', '04-05', '03-28', '04-16', '03-25', '04-25'])
  for (let year = 1900; year < 2100; year++) expect([year, new Date(easter(year) * 86_400_000).getUTCDay()]).toEqual([year, 0])
  expect([on('2008-03-17'), on('2008-03-18')]).toEqual(['stpatricks', 'easter']) // an early Easter waits for the shamrock
})

test('Hanukkah goes by the Hebrew calendar, a candle more from each evening', () => {
  const at = (date: string, hour: number) => new Date(`${date}T${String(hour).padStart(2, '0')}:00:00`).getTime()
  // the first evenings, as calendars print them
  for (const date of ['2024-12-25', '2025-12-14', '2026-12-04', '2028-12-12', '2029-12-01', '2030-12-20']) {
    expect([date, nightOf(at(date, 17)), nightOf(at(date, 18))]).toEqual([date, 0, 1])
  }
  const nights = ['04', '05', '06', '07', '08', '09', '10', '11'].map(d => nightOf(at(`2026-12-${d}`, 20)))
  expect(nights).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
  expect([nightOf(at('2026-12-12', 17)), nightOf(at('2026-12-12', 18))]).toEqual([8, 0])
  expect([holidayOf(at('2026-12-04', 17)), holidayOf(at('2026-12-04', 18)), holidayOf(at('2026-12-12', 17)), holidayOf(at('2026-12-12', 18))]).toEqual([undefined, 'hanukkah', 'hanukkah', 'christmas'])
  // in 2027 it starts on Christmas Eve: each keeps its own days
  expect(['24', '25', '26', '30', '31'].map(d => holidayOf(at(`2027-12-${d}`, 20)))).toEqual(['christmas', 'christmas', 'hanukkah', 'hanukkah', 'newyear'])
  expect(['01', '02'].map(d => holidayOf(at(`2028-01-${d}`, 12)))).toEqual(['newyear', 'christmas'])
  // flames: the night's candles from the right, and the one in the middle, set higher, that lights them
  const flames = (ms: number) => costumeOf('hanukkah', ms).front.slice(0, 2).map(row => row.map(c => (c === '#ff8800' ? '^' : ' ')).join('').trimEnd())
  expect(flames(at('2026-12-06', 20))).toEqual(['         ^', '             ^ ^ ^'])
  expect(flames(at('2026-12-11', 20))).toEqual(['         ^', ' ^ ^ ^ ^   ^ ^ ^ ^'])
  expect(flames(at('2026-07-01', 12))).toEqual(flames(at('2026-12-11', 20))) // tried on out of season: all of them
})

test('April Fools turns Clawd upside down, Pride trails a rainbow, and a year or an age is the right one', () => {
  const show = (holiday: Show['holiday'], at: number, cols = 0) => clawdRows(CALM, [], cols, { at, holiday })
  expect(text(show('aprilfools', 8000)).map(r => r.trimEnd())).toEqual(['', '    ▖▖ ▗▗', '  ▗▟█████▙▖', '   ▐▙███▟▌'])
  expect(text(show('aprilfools', 2000))[3]).toContain('▀▀▀▀▀') // the sunglasses too
  const trip = show('pride', 66_000, 60)
  expect(trip).toHaveLength(5)
  expect(trip.slice(2).map(runs => runs.find(r => r.text === '▀'.repeat(12)))).toEqual([
    { text: '▀'.repeat(12), color: '#ff0033', on: '#ff8800' }, { text: '▀'.repeat(12), color: '#ffcf33', on: '#1fa84f' }, { text: '▀'.repeat(12), color: '#4da6ff', on: '#9a4dff' },
  ])
  expect(text(show('pride', 60_000, 60)).join('')).not.toContain('▀'.repeat(12)) // not before it has moved
  const said = (holiday: Show['holiday'], date: string) => {
    const start = new Date(date).getTime()
    const turn = Array.from({ length: names.length * 11 }, (_, i) => start + i * 1000).map(at => clawd(CALM, false, 0, { at, holiday }).say)
    return turn.find(say => /\d{4}!|today/.test(say))
  }
  expect([said('newyear', '2026-12-31T12:00:00'), said('newyear', '2027-01-01T12:00:00'), said('birthday', '2027-02-24T12:00:00')]).toEqual(['2027!', '2027!', '2 today!'])
})

// A test each: every frame of every act is a lot to draw for one
for (const holiday of HOLIDAYS) {
  test(`the ${holiday} costume stays on through every act, and fits the box`, () => {
    const colors = new Set([...costumeOf(holiday, 0).front, ...costumeOf(holiday, 0).behind].flat().filter(Boolean))
    if (holiday === 'aprilfools') colors.add('#d97757') // nothing on: Clawd itself is the joke
    const show = (at: number, more: Show = {}) => clawdRows(CALM, [], 0, { at, holiday, ...more })
    const worn = (rows: ReturnType<typeof clawdRows>) => rows.slice(0, 3).flat().some(r => colors.has(r.color) || colors.has(r.on))
    for (const [i, name] of names.entries()) for (let f = 0; f < 44; f++) {
      const rows = show(i * TURN + f * 250)
      expect([holiday, name, f, worn(rows), rows.length]).toEqual([holiday, name, f, true, clawdHeight({ holiday, at: 0 })])
      expect([holiday, name, f, new Set(text(rows).map(row => row.length))]).toEqual([holiday, name, f, new Set([24])])
    }
    // the top hat gives its turn to the holiday's own act
    const party = Array.from({ length: 28 }, (_, f) => show(names.indexOf('hat') * TURN + f * 250))
    expect([holiday, party.flat(2).some(r => r.color === '#b0b0ff')]).toEqual([holiday, false])
    expect([holiday, new Set(party.map(p => JSON.stringify(p))).size > 3]).toEqual([holiday, true])
    // typing, waiting, still and on a trip alike
    expect(worn(clawdRows({ ...CALM, tps: [9] }, [], 60, { at: 0, holiday }))).toBe(true)
    expect(worn(clawdRows(CALM, ['a job'], 60, { at: 3000, holiday }))).toBe(true)
    expect(text(clawdRows(CALM, ['a job'], 60, { at: 3000, holiday }))[clawdHeight({ holiday }) - 3]).toContain('< a job') // beside the head still
    expect(worn(show(3000, { isStill: true }))).toBe(true)
    for (const at of [62_000, 181_000, 182_000]) expect([holiday, at, worn(clawdRows(CALM, [], 60, { at, holiday }))]).toEqual([holiday, at, true])
  })
}

test('the dino comes along to a holiday, on the same ground', () => {
  const visit = text(clawdRows(CALM, [], 40, { at: 310_000, holiday: 'christmas' }))
  expect(visit).toHaveLength(5)
  expect(visit[4]).toMatch(/▘▘ ▝▝ +▘▘ ▘▘/)
  expect(clawdHeight()).toBe(4)
})

test('/sysmon with a holiday tries its costume on, and without one goes by the calendar', async ($, on) => {
  const clock = mock.clock(on, { now: new Date(2027, 1, 10, 12).getTime() })
  on('process.run', () => ({ value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  on('command.register', (_$, e) => ({ value: { command: e.name } }))
  on('ui.open', () => ({ value: { isPlaced: true as const } }))
  await $.session.start({ cwd: '/tmp', surface: 'terminal', isInteractive: true })
  await clock.advance(1000)
  const ui = await $.ui.mount({ plugin: 'sysmon', surface: 'terminal', component: 'Pane', requestId: 'sysmon', props: { bodyColumns: 60 } as never })
  const hat = async () => !!(await ui.findAll({ type: 'Text' })).find(t => t.props.color === '#9a4dff' || t.props.backgroundColor === '#9a4dff')
  const run = async (args: string) => {
    const { text: said } = await $.command.run({ command: 'sysmon', args } as never)
    await clock.advance(1000)
    return said
  }
  expect(await hat()).toBe(false)
  expect(await run(' Halloween ')).toContain('dressed for halloween')
  expect(await hat()).toBe(true)
  expect(await run('arbor day')).toContain(`try ${HOLIDAYS.join(', ')}`)
  expect(await hat()).toBe(false)
  await run('halloween')
  expect(await run('')).toBe('Sysmon online.')
  expect(await hat()).toBe(false)
  await ui.unmount()
})

test('the pane redraws Clawd 4 times a second while it moves, and not for nothing', async ($, on) => {
  const clock = mock.clock(on)
  let isStill = false
  let writes = 0
  on('process.run', () => ({ value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  on('command.register', (_$, e) => ({ value: { command: e.name } }))
  on('ui.open', () => ({ value: { isPlaced: true as const } }))
  on('config.list', () => ({ value: [{ key: 'reduceMotion', label: 'Reduce motion', kind: 'boolean', value: isStill, provider: { plugin: 'engine', tier: 'core' }, isLocked: false }] as never }))
  on('state.set', ($, e, next) => {
    if (e.key === 'clawd') writes++
    return next(e)
  })
  await $.session.start({ cwd: '/tmp', surface: 'terminal', isInteractive: true })
  const dance = names.indexOf('dance') * TURN
  await clock.advance(dance + 1000)
  expect(writes).toBe(0) // nobody has seen it yet
  const mount = (surface: 'terminal' | 'desktop', bodyRows = 0) => $.ui.mount({
    plugin: 'sysmon', surface, component: 'Pane', requestId: 'sysmon', props: { bodyColumns: 60, ...(bodyRows ? { scroll: { bodyRows } } : {}) } as never,
  })
  const ui = await mount('terminal')
  const look = async () => (await ui.findAll({ type: 'Text' })).slice(-60).map(t => t.text).join('\n')
  const looks = new Set<string>()
  for (let i = 0; i < 8; i++) {
    await clock.advance(250)
    looks.add(await look())
  }
  expect(looks.size).toBe(8)
  const during = writes
  expect(during).toBeGreaterThanOrEqual(6)
  await clock.advance(4000) // to the end of the act, then at rest
  const rested = writes
  await clock.advance(3000)
  expect(writes).toBe(rested)
  // reduced motion, told within 5 seconds
  isStill = true
  await clock.advance(6000)
  const still = writes
  await clock.advance(30_000)
  expect(writes - still).toBeLessThanOrEqual(4) // two blinks
  isStill = false
  await ui.unmount()
  // gone from the screen: the clock stops by itself
  await clock.advance(5000)
  const gone = writes
  await clock.advance(30_000)
  expect(writes).toBe(gone)
  // the apps redraw once a second only, and a pane too short for Clawd has nothing to move
  for (const other of [await mount('desktop'), await mount('terminal', 8)]) {
    await clock.advance(20_000)
    expect(writes).toBe(gone)
    await other.unmount()
  }
})
