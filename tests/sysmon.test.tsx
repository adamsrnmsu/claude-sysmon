import { expect, mock, test } from 'claude-code/testing'
import type { AgentInfo } from 'claude-code'

import { alarms, bar, braille, cacheSend, cacheStep, clock, drops, dur, fit, fuse, graphRows, hitBar, iostatReader, parseNetstat, parsePmset, parseVmStat, rate, shortRows, signed, tiles, ttlOf } from '../hooks/register'
import { clawd, clawdRows, shift } from '../hooks/clawd'

const VM = `Mach Virtual Memory Statistics: (page size of 4096 bytes)
Pages free:                                     4797.
Pages active:                                     90.
Pages wired down:                                  5.
Pages purgeable:                                   2.
File-backed pages:                                82.
Anonymous pages:                                  12.
Pages stored in compressor:                        3.
Pages occupied by compressor:                      1.`

const NET = `Name       Mtu   Network       Address            Ipkts Ierrs     Ibytes    Opkts Oerrs     Obytes  Coll
lo0        16384 <Link#1>                         50     0       9999       50     0       9999     0
en0        1500  <Link#6>    02:00:00:00:00:01  3103464     0 4000     834989     0  900     0
en0        1500  10.0.0        host.lan         3103464     - 4000     834989     -  900     -
utun0      1380  <Link#20>                         5     0        100        5     0         50     0`

// iostat -d -C -U -n 0 -w 1 as it starts: the first row is the average since boot, the second the second just gone
const IOSTAT = `      cpu    load average
 us sy id   1m   5m   15m
  3  2 95  2.28 2.37 2.25
 30 12 58  2.42 2.40 2.26
`

// An entry of $.agent.list(): the fields the pane reads, over the rest at rest
const agent = (a: Pick<AgentInfo, 'id' | 'description' | 'type' | 'status'> & Partial<AgentInfo>): AgentInfo =>
  ({ kind: 'local_agent', taskStatus: 'running', label: a.description, startTime: 0, cwd: '/tmp', tokenCount: 0, tokenSamples: [], hasRow: true, ...a })

test('reads the CPU load from a running iostat, whatever pieces its output comes in', () => {
  // two minutes of it: the header comes back every 20 rows, and 100 takes a column more
  const rows = Array.from({ length: 120 }, (_, i) => [i % 7, i % 11, 100 - (i % 7) - (i % 11)])
  rows[50] = [100, 0, 0]
  rows[51] = [0, 0, 100]
  const line = (r: number[]) => `${r.map(n => String(n).padStart(n === 100 ? 4 : 3)).join('')}  12.50 103.07 9.00\n`
  const text = rows.map((r, i) => (i % 20 ? '' : '      cpu    load average\n us sy id   1m   5m   15m\n') + line(r)).join('')
  const all = rows.slice(1).map(r => ({ percent: 100 - r[2]!, load: [12.5, 103.07, 9] })) // all but the average since boot
  expect(iostatReader()(text)).toEqual(all)
  for (const size of [1, 2, 7, 64, 1000]) {
    const read = iostatReader()
    const got = Array.from({ length: Math.ceil(text.length / size) }, (_, i) => read(text.slice(i * size, (i + 1) * size))).flat()
    expect([size, got]).toEqual([size, all])
  }
  for (let cut = 0; cut <= 400; cut++) {
    const read = iostatReader()
    expect([cut, [...read(text.slice(0, cut)), ...read(text.slice(cut, 400))]]).toEqual([cut, iostatReader()(text.slice(0, 400))])
  }
  // a row that is not finished waits for its end
  const read = iostatReader()
  expect(read(IOSTAT)).toEqual([{ percent: 42, load: [2.42, 2.4, 2.26] }])
  expect(read('  1  2 9')).toEqual([])
  expect(read('7  1.00 1.00 1.00\n')).toEqual([{ percent: 3, load: [1, 1, 1] }])
  // a disk that comes or goes forces a row early: over no time at all it reads 0 0 0, which is not a busy CPU
  expect(read('  0  0  0  1.00 1.00 1.00\n')).toEqual([])
  // another iostat, another system, or none
  const terminal = '   0   12  3  2 95  1.00 1.00 1.00\n' // with the terminal's columns, which are not asked for
  for (const other of ['', '\n\n', terminal + terminal, 'iostat: illegal option -- C\nusage: iostat [-d]\n', 'avg-cpu:  %user   %nice %system %iowait  %steal   %idle\n           1.00    0.00    1.00    0.00    0.00   98.00\n'])
    expect(iostatReader()(`${IOSTAT.split('\n').slice(0, 2).join('\n')}\n${other}`)).toEqual([])
})

test('parses macOS vm_stat and netstat output', async () => {
  expect(parseVmStat(VM)).toBe(16 * 4096) // app memory (anonymous, less purgeable) + wired + compressor; no file caches
  expect(parseNetstat(NET)).toEqual({ rx: 4100, tx: 950 })
  expect(rate(2.5 * 1024 * 1024)).toBe('2.5 MB/s')
  expect(rate(500)).toBe('500 B/s')
})

test('braille draws a right-aligned line joined between points', async () => {
  // flat at the bottom: only the bottom dot row lit (0x40 left + 0x80 right = 0x28C0)
  expect(braille([0, 0, 0, 0], 100, 1, 2)).toEqual(['⣀⣀'])
  // one sample right-aligned in a 2-cell chart, at the top: right column top dot (0x08)
  expect(braille([100], 100, 1, 2)).toEqual(['⠀⠈'])
  // a jump from bottom to top in one step fills the whole right column of the cell
  expect(braille([0, 100], 100, 1, 1)).toEqual([String.fromCharCode(0x2800 + 0x40 + 0x08 + 0x10 + 0x20 + 0x80)])
  expect(braille([0, 50, 100], 100, 2, 3)).toHaveLength(2)
})

test('samples every second and draws the network and token-speed graphs in the pane', async ($, on) => {
  const clock = mock.clock(on, { now: PLAIN })
  let rx = 4000
  on('process.run', ($, e) => {
    const cmd = e.argv[0]
    if (cmd === 'sysctl') return { value: { exitCode: 0, stdout: String(16 * 4096 * 2), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    if (cmd === 'vm_stat') return { value: { exitCode: 0, stdout: VM, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    if (cmd === 'netstat') rx += 2048
    return { value: { exitCode: 0, stdout: NET.replace(' 4000 ', ` ${rx} `), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  on('command.register', (_$, e) => ({ value: { command: e.name } }))
  on('ui.open', () => ({ value: { isPlaced: true as const } }))
  await $.session.start({ cwd: '/tmp', surface: 'terminal', isInteractive: true })
  await clock.advance(3000)
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ plugin: 'sysmon', surface, component: 'Pane', requestId: 'sysmon', props: {} as never })
    expect(await ui.find({ type: 'Text', text: /MEM.*50% :: / })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /RX.*2\.0 KB\/s/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /TX.*0 B\/s/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /TOK/ })).toBeUndefined()
    // each label is a caption under its braille, the last graph's too
    const texts = (await ui.findAll({ type: 'Text' })).filter(t => t.props.color === '#ff00ff').map(t => t.text)
    expect(texts[texts.length - 1]).toMatch(/^▌TX/)
    expect(texts[0]).toMatch(/^[\u2800-\u28ff]+$/)
    const all = (await ui.findAll({ type: 'Text' })).map(t => t.text)
    expect(all.findIndex(t => /▘▘ ▝▝/.test(t))).toBeGreaterThan(all.findIndex(t => /^▌TPS/.test(t))) // Clawd at the bottom
    await ui.unmount()
  }
})

test('records context tokens after each main-thread turn', async ($, on) => {
  const clock = mock.clock(on)
  let tokens = 40_000
  on('process.run', (_$, e) => ({
    value: { exitCode: 0, stdout: e.argv[0] === 'sysctl' ? '131072' : e.argv[0] === 'vm_stat' ? VM : NET, stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
  }))
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  on('command.register', (_$, e) => ({ value: { command: e.name } }))
  on('ui.open', () => ({ value: { isPlaced: true as const } }))
  on('session.usage', () => ({ value: { startedAt: 0, rateLimits: [], context: { tokens, window: 200000 } } }))
  on('turn.complete', () => ({ text: 'ok' }))
  await $.session.start({ cwd: '/tmp', surface: 'terminal', isInteractive: true })
  await clock.advance(1000)
  const turn = { answer: 'ok', durationMs: 1, isAborted: false, reason: 'answer' as const }
  await $.turn.complete({ ...turn, turnId: 't1' })
  tokens = 80_000
  await $.turn.complete({ ...turn, turnId: 't2' })
  tokens = 5_000
  await $.turn.complete({ ...turn, turnId: 'sub', agentId: 'a1' }) // a subagent's turn adds no point
  const ui = await $.ui.mount({ plugin: 'sysmon', surface: 'terminal', component: 'Pane', requestId: 'sysmon', props: {} as never })
  expect(await ui.find({ type: 'Text', text: /TOK.*80\.0k\/200\.0k :: 2 turns/ })).toBeDefined()
  await ui.unmount()
})

test('the context is measured against the point where Claude Code compacts it', async ($, on) => {
  const { clock, pane } = paneRig($, on)
  const notes: string[] = []
  on('ui.notify', (_$, e) => (notes.push(e.text), { value: { isSent: true as const, channel: 'terminal_bell' } }))
  let tokens = 0
  // a 1M model that compacts at 367k, as 2.1.358 reports it
  let breakdown: object | undefined = { rawMaxTokens: 400_000, isAutoCompactEnabled: true, autoCompactThreshold: 367_000 }
  const asked: unknown[] = []
  on('session.usage', (_$, e) => {
    asked.push(e.breakdown)
    return { value: { startedAt: 0, rateLimits: [], context: { tokens, window: 1_000_000, ...(e.breakdown ? { breakdown } : {}) } } } as never
  })
  await $.session.start({ cwd: '/tmp', surface: 'terminal', isInteractive: true })
  await clock.advance(1000)
  const turn = async (n: number) => {
    tokens = n
    await $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, reason: 'answer', turnId: `t${n}` })
  }
  const ui = await pane()
  await turn(311_000)
  expect(await ui.find({ type: 'Text', text: /TOK 311\.0k\/367\.0k/ })).toBeDefined()
  expect(notes).toEqual([])
  await turn(312_000) // 85% of the way there
  expect(notes).toEqual(['TOK in the red'])
  // auto-compact off: the whole window counts
  breakdown = { rawMaxTokens: 1_000_000, isAutoCompactEnabled: false } // which has no threshold then
  await turn(849_000)
  expect(await ui.find({ type: 'Text', text: /TOK 849\.0k\/1000\.0k/ })).toBeDefined()
  expect(notes).toHaveLength(1)
  await turn(850_000)
  expect(notes).toHaveLength(2)
  // no breakdown to be had: the model's window
  breakdown = undefined
  await turn(10_000)
  expect(await ui.find({ type: 'Text', text: /TOK 10\.0k\/1000\.0k/ })).toBeDefined()
  expect(new Set(asked)).toEqual(new Set([undefined, 'summary'])) // estimated here; 'full' would ask the API
  await ui.unmount()
})

test('parses pmset battery and thermal state', async () => {
  const batt = ` -InternalBattery-0 (id=7405667)\t82%; discharging; 3:12 remaining present: true`
  const calm = `Note: No thermal warning level has been recorded\n\tCPU_Speed_Limit \t= 100`
  expect(parsePmset(batt, calm)).toEqual({ percent: 82, state: 'discharging', throttled: false })
  expect(parsePmset(batt, '\tCPU_Speed_Limit \t= 70')?.throttled).toBe(true)
  expect(parsePmset(batt, 'Thermal warning level set to 2.')?.throttled).toBe(true)
  expect(parsePmset(`Now drawing from 'AC Power'`, calm)).toBeNull() // a desktop Mac
})

test('formats bars, durations, compaction marks and red lines', async () => {
  expect(bar(50, 4)).toBe('▓▓░░')
  expect(bar(140, 2)).toBe('▓▓')
  expect(dur(72 * 60000)).toBe('1h12m')
  expect(dur(26 * 3600000)).toBe('1d2h')
  // 100k then 30k is a compaction: its mark lands in the right cell of a 2-cell row
  expect(drops([100, 120, 100, 30], 2)).toBe(' ▼')
  expect(drops([100, 90, 80], 2)).toBe('  ')
  // RX, TX and TPS are drawn about 15% shorter than the rest, in whole rows, and never vanish before them
  expect([0, 1, 2, 3, 4].map(shortRows)).toEqual([0, 1, 2, 3, 3])
  expect(graphRows(0, 5, 3, 2)).toBe(4) // no room given: full height
  expect(graphRows(60, 5, 3, 2)).toBe(4) // tall pane: capped
  expect(graphRows(27, 5, 3, 2)).toBe(4) // 5 text + 3 graphs of (label + 3) + 2 of (label + 4) = 27
  expect(graphRows(26, 5, 3, 2)).toBe(3) // 5 + 5 of (label + 3) = 25
  expect(graphRows(24, 5, 3, 2)).toBe(2)
  expect(graphRows(15, 5, 3, 2)).toBe(1)
  expect(graphRows(14, 5, 3, 2)).toBe(0) // too short: label readouts only
  expect(braille([1, 2], 2, 0, 3)).toEqual([])
  const calm = { mem: 50, cpu: null, rx: [], tx: [], memUsedGb: 0, memTotalGb: 0, tokens: [100], window: 1000, tps: [], limits: [{ kind: 'five_hour', percentUsed: 40 }], costUsd: 0, startedAt: 0, now: 0, running: 0, power: null, attn: [], prompt: '', sessions: 0, busy: 0, peerRunning: 0, cache: { loops: {}, labels: {}, hits: [], misses: 0, rewritten: 0, agentMisses: 0, agentRewritten: 0 } }
  expect(alarms(calm)).toEqual([])
  expect(alarms({ ...calm, mem: null })).toEqual([]) // no reading, no alarm
  expect(alarms({ ...calm, mem: 90 })).toEqual(['MEM'])
  expect(alarms({ ...calm, cpu: { percent: 100, load: [30, 30, 30] } })).toEqual([]) // a busy CPU is a build, not a problem
  expect(alarms({ ...calm, power: { percent: 100, state: 'charged', throttled: true } })).toEqual([]) // drawn blue
  expect(alarms({ ...calm, mem: 95, tokens: [900], limits: [{ kind: 'five_hour', percentUsed: 92 }], power: { percent: 10, state: 'discharging', throttled: false } }))
    .toEqual(['MEM', 'TOK', 'five_hour', 'PWR'])
})

test('shows limits, power, agents and the attention lines', async ($, on) => {
  const clock = mock.clock(on)
  const run = (stdout: string) => ({ value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
  on('process.run', (_$, e) => {
    const [cmd, , sub] = e.argv
    if (cmd === 'sysctl') return run('131072')
    if (cmd === 'vm_stat') return run(VM)
    if (cmd === 'hostname') return run('gibson\n')
    if (cmd === 'pmset') return run(sub === 'batt' ? '\t12%; discharging; 0:40 remaining' : '\tCPU_Speed_Limit \t= 100')
    return run(NET)
  })
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  on('command.register', (_$, e) => ({ value: { command: e.name } }))
  const titles: string[] = []
  on('ui.open', (_$, e) => (titles.push(e.title ?? ''), { value: { isPlaced: true as const } }))
  const notes: string[] = []
  on('ui.notify', (_$, e) => (notes.push(e.text), { value: { isSent: true as const, channel: 'terminal_bell' } }))
  on('session.usage', () => ({
    value: { startedAt: 3000 - 2 * 3600000, context: { tokens: 0, window: 200000 }, cost: { usd: 3 }, rateLimits: [{ kind: 'five_hour', percentUsed: 62, resetsAt: new Date(72 * 60000).toISOString() }] },
  }))
  on('agent.list', () => ({
    value: [
      agent({ id: 'a1', description: 'scan logs', type: 'Explore', status: 'running' }),
      agent({ id: 'a2', description: 'plan approval', type: 'Plan', status: 'waiting', name: 'planner' }),
    ],
  }))
  on('env.get', () => ({ value: '/home/me' }))
  on('fs.list', () => ({ value: [{ name: 'j1', kind: 'dir' as const, size: 0, mtimeMs: 0, isLink: false }, { name: 'j2', kind: 'dir' as const, size: 0, mtimeMs: 0, isLink: false }] }))
  on('fs.read', (_$, e) => ({
    value: e.path.includes('j1') ? JSON.stringify({ state: 'blocked', name: 'bennu PR', detail: 'approve the plan' }) : JSON.stringify({ state: 'working' }),
  }))
  await $.session.start({ cwd: '/tmp', surface: 'terminal', isInteractive: true })
  await clock.advance(3000)
  expect(titles[0]).toBe('>_ SYSMON :: gibson')
  expect(notes).toEqual(['PWR in the red']) // once, not every tick

  const ui = await $.ui.mount({ plugin: 'sysmon', surface: 'terminal', component: 'Pane', requestId: 'sysmon', props: {} as never })
  expect(await ui.find({ type: 'Text', text: /< agent waiting :: planner/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /< job blocked :: bennu PR :: approve the plan/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /UP.*2h00m :: ~\$3\.00 :: ~\$1\.50\/hr/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /AGT.*1 running/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /5H.*62%/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /PWR.*12% discharging/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /TPS/ })).toBeDefined()
  await ui.unmount()
})

test('sums agents and attention across live sessions from registry and heartbeats', async ($, on) => {
  const clock = mock.clock(on)
  const files: Record<string, unknown> = {
    '/h/.claude/sessions/1.json': { pid: 1, sessionId: 'me', name: 'this one', status: 'busy' },
    '/h/.claude/sessions/2.json': { pid: 2, sessionId: 'aaa', name: 'bennu', status: 'busy' },
    '/h/.claude/sessions/3.json': { pid: 3, sessionId: 'bbb', name: 'docs', status: 'idle' },
    '/h/.claude/sessions/9.json': { pid: 9, sessionId: 'dead', name: 'crashed', status: 'busy' },
    '/h/.claude/sessions/10.json': { sessionId: 'odd', name: 'no pid', status: 'busy' },
    '/h/.claude/sessions/11.json': null,
    '/h/.claude/sysmon/aaa.json': { at: 0, running: 2, attn: ['agent waiting :: planner'], prompt: 'Claude needs your permission to use Bash' },
    '/h/.claude/sysmon/bbb.json': { at: -60_000, running: 7, attn: [], prompt: '' }, // stale: its sysmon stopped
  }
  const run = (stdout: string, stderr = '') => ({ value: { exitCode: stderr ? 1 : 0, stdout, stderr, isStdoutTruncated: false, isStderrTruncated: false } })
  const asked: (readonly string[])[] = []
  on('process.run', (_$, e) => {
    if (e.argv[0] === 'kill') asked.push(e.argv)
    return e.argv[0] === 'sysctl' ? run('131072') : e.argv[0] === 'vm_stat' ? run(VM) : e.argv[0] === 'kill' ? run('', 'kill: 9: No such process\n') : run(NET)
  })
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  on('command.register', (_$, e) => ({ value: { command: e.name } }))
  on('ui.open', () => ({ value: { isPlaced: true as const } }))
  on('env.get', () => ({ value: '/h' }))
  on('session.id', () => ({ value: 'me' }))
  on('agent.list', () => ({ value: [agent({ id: 'a1', description: 'scan', type: 'Explore', status: 'running' })] }))
  on('fs.list', (_$, e) => ({
    value: e.path?.endsWith('sessions') ? ['1', '2', '3', '9', '10', '11'].map(n => ({ name: `${n}.json`, kind: 'file' as const, size: 1, mtimeMs: 0, isLink: false })) : [],
  }))
  on('fs.read', (_$, e) => {
    if (!(e.path in files)) throw new Error('ENOENT')
    return { value: JSON.stringify(files[e.path]) }
  })
  const written: Record<string, string> = {}
  on('fs.write', (_$, e) => ((written[e.path] = e.text), { value: undefined }))
  await $.session.start({ cwd: '/tmp', surface: 'terminal', isInteractive: true })
  await clock.advance(1000)

  const ui = await $.ui.mount({ plugin: 'sysmon', surface: 'terminal', component: 'Pane', requestId: 'sysmon', props: {} as never })
  expect(await ui.find({ type: 'Text', text: /AGT.*3 running :: 3 sessions, 2 busy/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /< session bennu :: Claude needs your permission/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /< agent waiting :: planner @ bennu/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /crashed|docs/ })).toBeUndefined()
  await ui.unmount()
  expect(asked).toEqual([['kill', '-0', '1', '2', '3', '9']]) // signal 0 only asks; nothing else may ever be sent
  expect(JSON.parse(written['/h/.claude/sysmon/me.json']!)).toMatchObject({ running: 1, attn: [], prompt: '' })
})

test('Clawd says what waits on the person, and rests and blinks between its acts', async () => {
  const calm = { mem: 50, cpu: null, rx: [], tx: [], memUsedGb: 0, memTotalGb: 0, tokens: [], window: 0, tps: [0], limits: [], costUsd: 0, startedAt: 0, now: 0, running: 0, power: null, attn: [], prompt: '', sessions: 0, busy: 0, peerRunning: 0, cache: { loops: {}, labels: {}, hits: [], misses: 0, rewritten: 0, agentMisses: 0, agentRewritten: 0 } }
  const at = (sec: number) => clawd({ ...calm, now: sec * 1000 }, false, 0)
  expect(clawd({ ...calm, now: 41_000 }, true, 0)).toEqual({ pose: 'idle', say: '', x: 0 }) // no act while relaying
  expect(clawdRows(calm, ['session x :: needs you'], 0)[1]!.map(r => r.text).join('')).toMatch(/< session x :: needs you/)
  expect(clawd({ ...calm, mem: 95, now: 8_000 }, false, 0)).toEqual({ pose: 'idle', say: '', x: 0 }) // no alarm reaction
  for (const sec of [7, 10, 18, 29, 32]) expect([sec, at(sec)]).toEqual([sec, { pose: 'idle', say: '', x: 0 }]) // 4 seconds of rest
  expect(at(30)).toEqual({ pose: 'blink', say: '', x: 0 }) // a blink every 15s
  expect(at(31).pose).toBe('idle')
  // the sixth act pulls out a flower, the ninth puts on a hat
  expect([at(55).say, at(57).say]).toEqual(['', 'ta-da']) // the flower comes out before the ta-da
  expect(clawdRows({ ...calm, now: 57_000 }, [], 0)[0]).toContainEqual({ text: '✿', color: '#ff79c6' })
  expect(clawdRows({ ...calm, now: 88_000 }, [], 0)[0]!.some(r => r.text.includes('▄███▄') && r.color === '#b0b0ff')).toBe(true)
  expect(clawdRows({ ...calm, now: 8_000 }, [], 0)[0]!.every(r => r.color === '#d97757')).toBe(true) // no hat, no hat color
})

test('Clawd crosses the bottom once every 2 minutes, by canoe and then by hopping', () => {
  const calm = { mem: 50, cpu: null, rx: [], tx: [], memUsedGb: 0, memTotalGb: 0, tokens: [], window: 0, tps: [0], limits: [], costUsd: 0, startedAt: 0, now: 0, running: 0, power: null, attn: [], prompt: '', sessions: 0, busy: 0, peerRunning: 0, cache: { loops: {}, labels: {}, hits: [], misses: 0, rewritten: 0, agentMisses: 0, agentRewritten: 0 } }
  const at = (sec: number, cols = 40) => clawd({ ...calm, now: sec * 1000 }, false, cols)
  expect(at(59).x).toBe(0) // home until halfway through the cycle
  expect(at(60)).toEqual({ pose: 'canoe', say: '', x: 0 })
  expect(at(61)).toEqual({ pose: 'stroke', say: '', x: 3 }) // 3 columns a second, the paddle on the other side
  expect(at(72).x).toBe(36)
  expect(at(73).x).toBe(0) // off the right edge of a 40-column pane: home again
  expect(at(181)).toEqual({ pose: 'hop', say: '', x: 3 }) // the next trip hops
  expect(at(182)).toEqual({ pose: 'idle', say: '', x: 6 })
  expect(at(61, 0).x).toBe(0) // no room, no trip
  expect(clawd({ ...calm, now: 61_000 }, true, 40).x).toBe(0) // not while relaying
  expect(clawd({ ...calm, tps: [40], now: 61_000 }, false, 40).x).toBe(0) // nor while streaming
  // the canoe is wood with blue water behind it, and Clawd moved right
  const rows = clawdRows({ ...calm, now: 62_000 }, [], 40)
  expect(rows[3]!.map(r => r.text).join('')).toMatch(/^ {5}~~ ▝▀{8}▘/)
  expect(rows[3]).toContainEqual({ text: '~~', color: '#4da6ff' })
  expect(rows[2]).toContainEqual({ text: '/', color: '#a0522d' })
  expect(rows.slice(0, 3).flat().some(r => r.text.includes('~'))).toBe(false) // the wake is on the water row alone
  expect(rows[1]!.find(r => r.text.includes('▐▛'))!.color).toBe('#d97757') // Clawd stays clay in the canoe
  expect(clawdRows({ ...calm, now: 61_000 }, [], 40)[2]).toContainEqual({ text: '\\', color: '#a0522d' })
  expect(clawdRows({ ...calm, now: 60_000 }, [], 40)[3]!.map(r => r.text).join('')).toMatch(/^ {2}▝▀/) // no wake before it moves
  expect(at(72, 38).x).toBe(0) // its last step would put it on the edge column: home instead
  // a hop is all clay, with no water
  const hop = clawdRows({ ...calm, now: 181_000 }, [], 40)
  expect(hop.flat().every(r => r.color === '#d97757')).toBe(true)
  expect(hop[3]!.map(r => r.text).join('')).toBe(' '.repeat(24))
  // past the edge it is gone: no row outgrows the pane, which would end it in a mark
  for (let sec = 60; sec < 73; sec++) for (const row of clawdRows({ ...calm, now: sec * 1000 }, [], 40)) expect(row.map(r => r.text).join('').length).toBeLessThanOrEqual(40)
  // one attention line is enough to keep Clawd home
  expect(clawdRows({ ...calm, now: 61_000 }, ['a'], 40)[3]!.map(r => r.text).join('')).toMatch(/^ {4}▘▘/)
})

test('every third trip a dino walks in, high-fives Clawd and sinks away', () => {
  const calm = { mem: 50, cpu: null, rx: [], tx: [], memUsedGb: 0, memTotalGb: 0, tokens: [], window: 0, tps: [0], limits: [], costUsd: 0, startedAt: 0, now: 0, running: 0, power: null, attn: [], prompt: '', sessions: 0, busy: 0, peerRunning: 0, cache: { loops: {}, labels: {}, hits: [], misses: 0, rewritten: 0, agentMisses: 0, agentRewritten: 0 } }
  const at = (sec: number, cols = 40) => clawd({ ...calm, now: sec * 1000 }, false, cols)
  const text = (sec: number, row: number) => clawdRows({ ...calm, now: sec * 1000 }, [], 40)[row]!.map(r => r.text).join('')
  // in a 40-column pane it walks 26 columns to Clawd in 9 seconds, from the right edge, a stride a second
  expect(at(300)).toEqual({ pose: 'idle', say: '', x: 0, dino: { x: 40, y: 0, step: false } })
  expect(at(301)).toEqual({ pose: 'idle', say: '', x: 0, dino: { x: 37, y: 0, step: true } })
  expect(at(308).dino).toEqual({ x: 16, y: 0, step: false })
  expect(at(309)).toEqual({ pose: 'hop', say: '', x: 0, dino: { x: 14, y: -1, step: false } }) // up for the high five
  expect(at(310)).toEqual({ pose: 'idle', say: '', x: 0, dino: { x: 14, y: 0, step: false } }) // down again
  expect(at(311).dino).toEqual({ x: 14, y: 1, step: false }) // sinking
  expect(at(312).dino).toEqual({ x: 14, y: 2, step: false })
  expect(at(313).dino).toBeUndefined() // gone
  expect(at(300, 23).dino).toBeUndefined() // no room for two
  expect(at(300, 24).dino).toBeDefined()
  expect(at(420).pose).toBe('canoe') // then the canoe again
  // the drawing: a stride, the spark between their heads, the dino in leaf green
  expect(text(301, 3)).toBe('    ▘▘ ▝▝'.padEnd(35) + '    ▝▘ ▝▘ ') // Clawd's feet, then the dino's at column 37
  expect(text(309, 0)).toBe('   ▐▛███▜▌  ✶ ▀█▄     ')
  expect(clawdRows({ ...calm, now: 309_000 }, [], 40)[0]).toContainEqual({ text: '✶', color: '#ffd000' })
  expect(clawdRows({ ...calm, now: 310_000 }, [], 40)[1]).toContainEqual({ text: ' ▀█▄     ', color: '#7ccf5a' })
  expect(text(310, 0)).toBe(' '.repeat(22)) // no spark once they land
  expect(text(311, 2)).toBe('  ▝▜█████▛▘   ▀█▄     ')
  expect(shift(['a', 'b', 'c', 'd'], -1)).toEqual(['b', 'c', 'd', ' '])
  expect(shift(['a', 'b', 'c', 'd'], 2)).toEqual([' ', ' ', 'a', 'b'])
  expect(shift(['a', 'bb', 'c', 'd'], 1)).toEqual([' ', 'a', 'bb', 'c']) // blank rows as wide as the top row
  expect(shift(['a', '', 'c', 'd'], 0)).toEqual(['a', '', 'c', 'd']) // an empty row stays empty
  expect(at(301, 23).x).toBe(0) // a dino trip with no room is no trip at all
})

const NOCACHE = { loops: {}, labels: {}, hits: [], misses: 0, rewritten: 0, agentMisses: 0, agentRewritten: 0 }
const BASE = { mem: 50, cpu: null, rx: [], tx: [], memUsedGb: 0, memTotalGb: 0, tokens: [], window: 0, tps: [], limits: [], costUsd: 0, startedAt: 0, now: 0, running: 0, power: null, attn: [], prompt: '', sessions: 0, busy: 0, peerRunning: 0, cache: NOCACHE }
const use = (read: number, write: number, ttl?: '5m' | '1h') => ({
  input_tokens: 10, output_tokens: 50, cache_read_input_tokens: read, cache_creation_input_tokens: write, model: 'claude-opus-5-5',
  ...(ttl ? { ephemeral_5m_input_tokens: ttl === '5m' ? write : 0, ephemeral_1h_input_tokens: ttl === '1h' ? write : 0 } : {}),
})
const T0 = 1_000_000_000 // a wall-clock start, so a sum and a difference of times differ
const prev0 = (s: { cache: { loops: Record<string, { at: number }> } }) => s.cache.loops.main!.at

test('a request going out restarts its clock while the response streams', async () => {
  const s = cacheStep(BASE, 'a1', T0, use(0, 50_000, '5m'))
  const sent = cacheSend(s, 'a1', T0 + 250_000) // after a 4m10s wait on a tool
  expect(sent.since).toBe(T0)
  expect(sent.next.cache.loops.a1).toMatchObject({ at: T0 + 250_000, ttl: 300_000, ctx: 50_010, done: false })
  expect(fuse(sent.next.cache.loops.a1!, T0 + 400_000).state).toBe('RUN') // streaming 2:30: not burned
  const fresh = cacheSend(BASE, undefined, T0)
  expect(fresh.since).toBeUndefined()
  expect(fresh.next.cache.loops.main).toEqual({ at: T0, ttl: 0, ctx: 0, read: 0, write: 0, done: false })
  // the response then lands against the request before it, not against itself
  expect(cacheStep(sent.next, 'a1', T0 + 400_000, use(0, 51_000, '5m'), sent.since).cache.agentMisses).toBe(1)
})

test('reads the cache lifetime from the write split and keeps the last one seen', async () => {
  expect(ttlOf(use(0, 100, '1h'))).toBe(3_600_000)
  expect(ttlOf(use(0, 100, '5m'))).toBe(300_000)
  expect(ttlOf({ ...use(0, 100), ephemeral_5m_input_tokens: 1, ephemeral_1h_input_tokens: 0 })).toBe(300_000)
  expect(ttlOf({ ...use(0, 100), ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 1 })).toBe(3_600_000)
  expect(ttlOf(use(100, 0), 300_000)).toBe(300_000) // a pure read names no lifetime
  expect(ttlOf(use(100, 0))).toBe(0)
  expect(ttlOf({ ...use(100, 0), ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 0 }, 3_600_000)).toBe(3_600_000) // a split of nothing
  expect(clock(61_999)).toBe('1:01')
  expect(clock(3_725_000)).toBe('1:02:05')
  expect(signed(-61_000)).toBe('-1:01')
  expect(signed(0)).toBe('0:00')
})

test('counts a rebuild only after a pause of more than 5 minutes whose read collapsed', async () => {
  let s = cacheStep(BASE, undefined, T0, use(0, 100_000, '1h'))
  s = cacheStep(s, undefined, T0 + 60_000, use(100_000, 2_000), T0) // warm read
  expect(s.cache.misses).toBe(0)
  expect(s.cache.hits.map(Math.round)).toEqual([0, 98])
  expect(s.cache.loops.main!.ttl).toBe(3_600_000) // kept from the first write
  s = cacheStep(s, undefined, T0 + 60_000 + 6 * 60_000, use(102_000, 1_000), T0 + 60_000) // long gap but read: the 1h entry held
  expect(s.cache.misses).toBe(0)
  const before = s
  s = cacheStep(s, undefined, T0 + 2 * 3_600_000, use(0, 104_000), prev0(s)) // after the hour: rebuilt
  expect(s.cache).toMatchObject({ misses: 1, rewritten: 104_000 })
  // exactly 5 minutes, or a read of exactly half the last prompt, is not a rebuild
  const prev = before.cache.loops.main!
  expect(cacheStep(before, undefined, prev.at + 300_000, use(0, 104_000), prev.at).cache.misses).toBe(0)
  expect(cacheStep(before, undefined, prev.at + 300_001, use(prev.ctx / 2, 1), prev.at).cache.misses).toBe(0)
  expect(cacheStep(before, undefined, prev.at + 300_001, use(prev.ctx / 2 - 1, 1), prev.at).cache.misses).toBe(1)
  expect(cacheStep(before, undefined, prev.at + 300_001, use(0, 1)).cache.misses).toBe(0) // no earlier request: nothing to rebuild
  expect(cacheStep(BASE, undefined, T0 + 300_001, use(0, 1), T0).cache.misses).toBe(0) // no record of it either
  // a subagent waiting 6 minutes on a tool loses its 5m entry
  s = cacheStep(s, 'a1', T0, use(0, 50_000, '5m'))
  s = cacheStep(s, 'a1', T0 + 6 * 60_000, use(0, 51_000, '5m'), T0)
  expect(s.cache).toMatchObject({ agentMisses: 1, agentRewritten: 51_000, misses: 1 })
  expect(s.cache.hits).toHaveLength(4) // agents stay off main's hit graph
  expect(cacheStep(BASE, undefined, T0, { ...use(0, 0), input_tokens: 0 }).cache.hits).toEqual([0]) // an empty prompt reads as 0%
})

test('an agent back after more than half an hour still counts as a rebuild, whatever ran in between', async () => {
  let s = cacheStep(BASE, 'a1', T0, use(0, 120_000, '5m'))
  const back = T0 + 32 * 60_000
  s = cacheStep(s, undefined, back - 1000, use(0, 1_000, '1h')) // main asks something while a1 is quiet
  s = cacheStep(s, 'a2', back - 1000, use(0, 1_000, '5m'))
  // its tile is gone by then, so a dead agent does not burn on in the pane forever
  expect(tiles(s.cache, T0 + 30 * 60_000 - 1, 60).total).toBe(2)
  expect(tiles(s.cache, T0 + 30 * 60_000, 60).total).toBe(1)
  s = cacheStep(s, 'a1', back, use(0, 121_000, '5m'), s.cache.loops.a1!.at)
  expect(s.cache).toMatchObject({ agentMisses: 1, agentRewritten: 121_000 })
  // the record holds the 200 agents heard from last, and main however old it is
  for (let i = 0; i < 250; i++) s = cacheStep(s, `b${i}`, back + 1 + i, use(0, 1, '5m'))
  const kept = Object.keys(s.cache.loops)
  expect(kept).toHaveLength(201)
  expect([kept.includes('main'), kept.includes('a1'), kept.includes('b49'), kept.includes('b50'), kept.includes('b249')]).toEqual([true, false, false, true, true])
})

test('fuses: running agents burn while they wait, finished ones cool, main warns when cold', async () => {
  const loop = { at: T0, ttl: 300_000, ctx: 64_000, read: 0, write: 0, done: false }
  const at = (left: number) => T0 + 300_000 - left
  expect(fuse(loop, at(60_001)).state).toBe('RUN')
  expect(fuse(loop, at(60_000)).state).toBe('LOW')
  expect(fuse(loop, at(1)).state).toBe('LOW')
  expect(fuse(loop, at(0))).toMatchObject({ state: 'BURN', glyph: '✗', left: 0 })
  const done = { ...loop, done: true }
  expect(fuse(done, at(60_001)).state).toBe('WARM')
  expect(fuse(done, at(60_000)).state).toBe('COOL')
  expect(fuse(done, at(1)).state).toBe('COOL')
  expect(fuse(done, at(0))).toMatchObject({ state: 'COLD', color: '#4da6ff' })
  expect(fuse({ ...loop, ttl: 0 }, at(0)).ttl).toBe(300_000) // an agent's lifetime unseen: 5 minutes
  expect(fuse({ ...loop, ttl: 3_600_000 }, T0 + 3_700_000, true)).toMatchObject({ state: 'COLD', color: '#4da6ff' })
  expect(fuse({ ...loop, ttl: 0 }, T0 + 9_000_000, true)).toMatchObject({ state: 'SEEN', ttl: 0 }) // main's unseen: no countdown
})

test('tiles: most urgent first, cold last, a finished agent leaves 10 minutes after going cold', async () => {
  const loop = { at: T0, ttl: 300_000, ctx: 1, read: 0, write: 0, done: false }
  const now = T0 + 400_000
  const cache = {
    ...NOCACHE,
    labels: { a1: 'T8 implement', a2: 'T9 review:spec', a3: 'T10 fix', a4: 'long gone', a5: '' },
    loops: {
      main: loop,
      a1: { ...loop, at: T0 + 300_000 }, // running, 3:20 left
      a3: { ...loop, at: T0 - 200_000, done: true }, // cold 5:00
      a2: { ...loop, at: T0 + 50_000 }, // running, burned 0:50 ago
      a4: { ...loop, at: now - 300_000 - 600_000, done: true }, // cold exactly 10 minutes: gone
      a5: { ...loop, at: now - 300_000 - 599_999, done: true }, // cold just under: shown, by id
    },
  }
  const t = tiles(cache, now, 41)
  expect(t.total).toBe(4)
  expect(t.lines).toHaveLength(4) // two tiles a row at 41 columns
  expect(t.lines[0]!.map(r => r.text)).toEqual(['T9 review:spe ✗ BURN ', 'T8 implement  ▸ RUN'])
  expect(t.lines[1]!.map(r => r.text)).toEqual(['░░░░░░░░░░░░ -0:50   ', '▓▓▓▓▓▓▓▓░░░░ 3:20'])
  expect(t.lines[2]!.map(r => r.text)).toEqual([`${'a5'.padEnd(13)} ○ COLD `, 'T10 fix       ○ COLD']) // longest cold first
  expect(t.count('COLD')).toBe(2)
  expect(t.count('RUN', 'BURN')).toBe(2)
  expect(tiles(cache, now, 40).lines[0]).toHaveLength(1) // one tile a row under 41 columns
  expect(tiles(cache, now, 10).lines[0]).toHaveLength(1) // and still one when it does not fit
  expect(tiles(cache, now, 20, 1)).toMatchObject({ total: 4, hidden: 3 })
})

type Body = Extract<Parameters<typeof test>[1], (...a: never[]) => unknown>
// Starts in 1970, on a day when Clawd wears a Santa hat; PLAIN is one when it wears nothing
const PLAIN = new Date(1970, 1, 10, 12).getTime()
const paneRig = ($: Parameters<Body>[0], on: Parameters<Body>[1], now = 0) => {
  const clock = mock.clock(on, { now })
  const out = (argv: readonly string[]) => argv[0] === 'sysctl' ? '131072' : argv[0] === 'vm_stat' ? VM
    : argv[0] === 'pmset' ? (argv[2] === 'batt' ? power.batt : power.therm)
    : argv[0] === 'netstat' ? NET.replace(' 4000 ', ` ${4000 + net.bytes} `) : ''
  const ran: (readonly string[])[] = []
  const power = { batt: '\t80%; discharging; 3:00 remaining', therm: '\tCPU_Speed_Limit \t= 100' }
  // received so far, more at each read, whether netstat fails, and what it waits for
  const net = { bytes: 0, perRead: 0, isDown: false, held: undefined as Promise<void> | undefined }
  // iostat: what it was started with, and the way to have it write, or end. It runs on only where a test asks: with a
  // stream open, the test clock takes ten times as long for every second.
  const iostat = { starts: [] as string[], isMissing: false, runsOn: false, write: (_text: string, _stream?: 'stderr') => {}, end: () => {} }
  on('process.spawn', async function* (_$, e) {
    iostat.starts.push(e.argv.join(' '))
    if (iostat.isMissing) throw new Error('ENOENT')
    const waiting: ({ stream: 'stdout' | 'stderr'; text: string } | null)[] = [{ stream: 'stdout', text: IOSTAT }]
    let wake = () => {}
    iostat.write = (text, stream = 'stdout' as never) => (waiting.push({ stream, text }), wake())
    iostat.end = () => (waiting.push(null), wake())
    for (;;) {
      const piece = waiting.shift()
      if (piece === null || (piece === undefined && !iostat.runsOn)) return { value: { code: 0, signal: null } }
      if (piece === undefined) await new Promise<void>(resolve => (wake = resolve))
      else yield piece
    }
  })
  on('process.run', async (_$, e) => {
    ran.push(e.argv)
    if (e.argv[0] === 'netstat') {
      net.bytes += net.perRead
      await net.held
      if (net.isDown) throw new Error('timed out')
    }
    return { value: { exitCode: 0, stdout: out(e.argv), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  on('command.register', (_$, e) => ({ value: { command: e.name } }))
  on('ui.open', () => ({ value: { isPlaced: true as const } }))
  on('agent.spawn', () => ({ model: 'claude-opus-5-5', agentId: 'a1' }))
  on('turn.complete', () => ({ text: 'ok' }))
  const rig = { usage: use(0, 180_000, '1h') as ReturnType<typeof use>, agent: use(0, 60_000, '5m') }
  // biome-ignore lint/correctness/useYield: a request that streams nothing and ends with its usage
  on('turn.step', async function* (_$, e) {
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn' as const, usage: e.agentId ? rig.agent : rig.usage }
  })
  const step = async (agentId?: string) => {
    const s = $.turn.step({ turnId: 't', index: 0, model: 'claude-opus-5-5', messageCount: 3, ...(agentId ? { agentId } : {}) })
    for await (const _ of s);
    return s.result
  }
  const pane = (bodyRows?: number) => $.ui.mount({
    plugin: 'sysmon', surface: 'terminal', component: 'Pane', requestId: 'sysmon',
    props: { bodyColumns: 60, ...(bodyRows ? { scroll: { bodyRows } } : {}) } as never,
  })
  return { clock, rig, step, pane, iostat, ran, net, power }
}

test('the hit bar has a column for each request, red for the share that the cache did not serve', () => {
  const [hit, miss] = ['#00a046', '#ff0033']
  // the first request is left out: there was no cache to hit yet
  expect(hitBar([0, 100, 97, 93, 50, 6, 0], 10)).toEqual([
    { text: '    ██', color: hit }, // nothing yet, then a few new tokens, as in any turn
    { text: '▇▄', color: hit, on: miss },
    { text: '██', color: miss },
  ])
  expect(hitBar([], 4)).toEqual([{ text: '    ', color: hit }])
  expect(hitBar([0], 4)).toEqual([{ text: '    ', color: hit }])
  // the newest at the right edge, and never wider than the pane
  const many = [...Array(300).fill(0), ...Array(5).fill(100)]
  expect(hitBar(many, 8)).toEqual([{ text: '███', color: miss }, { text: '█████', color: hit }])
})

test('draws the cache section from model requests and subagent spawns', async ($, on) => {
  const { clock, rig, step } = paneRig($, on)
  await $.session.start({ cwd: '/tmp', surface: 'terminal', isInteractive: true })
  rig.usage = use(0, 180_000) // no lifetime named yet
  await step()
  await clock.advance(2000)
  let ui = await $.ui.mount({ plugin: 'sysmon', surface: 'terminal', component: 'Pane', requestId: 'sysmon', props: { bodyColumns: 60 } as never })
  expect(await ui.find({ type: 'Text', text: /CACHE.*· SEEN :: last 0:02 ago :: ttl \? :: 180\.0k/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^░{60}$/ })).toBeDefined()
  await ui.unmount()
  rig.usage = use(180_000, 1_000, '1h')
  await step()
  await $.agent.spawn({ tool_use_id: 'w1', prompt: 'go', description: 'T8 implement', subagentType: 'general-purpose', provider: { plugin: 'engine', tier: 'core' }, parentModel: 'claude-opus-5-5', background: true } as never)
  await step('a1')
  await clock.advance(2000)
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ plugin: 'sysmon', surface, component: 'Pane', requestId: 'sysmon', props: { bodyColumns: 60 } as never })
    expect(await ui.find({ type: 'Text', text: /CACHE.*● WARM :: 59:58 left :: ttl 1h :: 181\.0k/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /^▓{60}$/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /SUB.*1 :: 1 run · 0 low · 0 burn · 0 warm$/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /T8 implement {2}▸ RUN/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /HIT.*99\.4% :: 0 of 1 missed :: read 180\.0k · write 1\.0k/ })).toBeDefined()
    // the label heads its bar, as CACHE's does: two bars in a row would read as one
    const all = (await ui.findAll({ type: 'Text' })).map(t => t.text)
    const label = all.findIndex(t => /^▌HIT .*missed/.test(t))
    expect(all.slice(label).find(t => t.length === 60)).toBe('█'.padStart(60))
    expect(await ui.find({ type: 'Text', text: /BILL.*no rebuilds/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /next turn rewrites/ })).toBeUndefined()
    await ui.unmount()
    // a narrow pane names the misses in full, where a longer label would be cut short
    const slim = await $.ui.mount({ plugin: 'sysmon', surface, component: 'Pane', requestId: 'sysmon', props: { bodyColumns: 35 } as never })
    expect(await slim.find({ type: 'Text', text: /^▌HIT 99\.4% :: 0 of 1 missed$/ })).toBeDefined()
    await slim.unmount()
  }
  // the agent finishes: its tile cools instead of burning
  await $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, reason: 'answer', turnId: 'x', agentId: 'a1' })
  ui = await $.ui.mount({ plugin: 'sysmon', surface: 'terminal', component: 'Pane', requestId: 'sysmon', props: { bodyColumns: 60 } as never })
  expect(await ui.find({ type: 'Text', text: /SUB.*1 :: 0 run · 0 low · 0 burn · 1 warm/ })).toBeDefined()
  await ui.unmount()
  // past its lifetime main goes cold and says what the next turn costs (5 minutes here: an hour is a slow test)
  rig.usage = use(180_000, 1_000, '5m')
  await step()
  await clock.advance(299_000)
  ui = await $.ui.mount({ plugin: 'sysmon', surface: 'terminal', component: 'Pane', requestId: 'sysmon', props: { bodyColumns: 60 } as never })
  expect(await ui.find({ type: 'Text', text: /CACHE.*◐ COOL :: 0:01 left/ })).toBeDefined()
  await ui.unmount()
  await clock.advance(1000)
  ui = await $.ui.mount({ plugin: 'sysmon', surface: 'terminal', component: 'Pane', requestId: 'sysmon', props: { bodyColumns: 60 } as never })
  expect(await ui.find({ type: 'Text', text: /CACHE.*○ COLD :: cold 0:00/ })).toBeDefined()
  await ui.unmount()
  await clock.advance(5000)
  ui = await $.ui.mount({ plugin: 'sysmon', surface: 'terminal', component: 'Pane', requestId: 'sysmon', props: { bodyColumns: 60 } as never })
  expect(await ui.find({ type: 'Text', text: /CACHE.*○ COLD :: cold 0:05/ })).toBeDefined()
  // cold is blue: the row, its bar and the warning
  expect((await ui.find({ type: 'Text', text: /^○ COLD :: cold 0:05/ }))?.props.color).toBe('#4da6ff')
  expect((await ui.find({ type: 'Text', text: /^░{60}$/ }))?.props.color).toBe('#4da6ff')
  expect((await ui.find({ type: 'Text', text: /next turn rewrites 181\.0k tok/ }))?.props.color).toBe('#4da6ff')
  await ui.unmount()
  rig.usage = use(0, 182_000, '1h')
  await step()
  ui = await $.ui.mount({ plugin: 'sysmon', surface: 'terminal', component: 'Pane', requestId: 'sysmon', props: { bodyColumns: 60 } as never })
  expect(await ui.find({ type: 'Text', text: /BILL.*main 1 \(182\.0k\) :: agents 0 \(0\) :: rebuilt after a pause/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /HIT.*0\.0% :: 1 of 3 missed/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^█$/ })).toMatchObject({ props: { color: '#ff0033' } })
  await ui.unmount()
})

test('the cache rows count toward fitting the graphs to the pane', async ($, on) => {
  const { clock, rig, step, pane } = paneRig($, on, PLAIN)
  rig.usage = use(0, 180_000, '5m')
  await $.session.start({ cwd: '/tmp', surface: 'terminal', isInteractive: true })
  await step()
  await $.agent.spawn({ tool_use_id: 'w1', prompt: 'go', description: 'T8 implement', subagentType: 'general-purpose', provider: { plugin: 'engine', tier: 'core' }, parentModel: 'claude-opus-5-5', background: true } as never)
  await step('a1')
  await clock.advance(1000)
  // text rows: UP, AGT, PWR, MEM, CPU, CACHE, its bar, SUB, 2 tile rows, HIT, its bar, BILL = 13; Clawd 4; short graphs RX TX TPS
  const brailleRows = async (room: number) => {
    const ui = await pane(room)
    const n = (await ui.findAll({ type: 'Text' })).filter(t => /^[\u2800-\u28ff]+$/.test(t.text)).length
    await ui.unmount()
    return n
  }
  expect(await brailleRows(29)).toBe(9) // 17 text + 3 x (label + 3) = 29
  expect(await brailleRows(28)).toBe(6)
  // a cold main adds its warning row
  await clock.advance(300_000)
  expect(await brailleRows(30)).toBe(9)
  expect(await brailleRows(29)).toBe(6)
})

test('the power row and the compaction marks count toward the fit too', async ($, on) => {
  const { step, pane, clock } = paneRig($, on, PLAIN)
  const ctx = [40_000, 100_000, 20_000]
  on('session.usage', () => ({ value: { startedAt: 0, rateLimits: [], context: { tokens: ctx.shift() ?? 0, window: 200_000 } } }))
  await $.session.start({ cwd: '/tmp', surface: 'terminal', isInteractive: true })
  await step()
  await $.agent.spawn({ tool_use_id: 'w1', prompt: 'go', description: 'T8 implement', subagentType: 'general-purpose', provider: { plugin: 'engine', tier: 'core' }, parentModel: 'claude-opus-5-5', background: true } as never)
  await step('a1')
  const turn = { answer: 'ok', durationMs: 1, isAborted: false, reason: 'answer' as const }
  await $.turn.complete({ ...turn, turnId: 't1' })
  await $.turn.complete({ ...turn, turnId: 't2' }) // 100k to 20k: a compaction mark
  await clock.advance(5000) // the slow pass reads the battery
  // text rows: UP, AGT, PWR, MEM, CPU, marks, CACHE, bar, SUB, 2 tile rows, HIT, bar, BILL = 14; Clawd 4; short RX TX TPS, tall TOK
  const tight = await pane(34) // 18 + 4 x (label + 3) = 34; any row left uncounted makes TOK 4 rows
  const m = (await tight.findAll({ type: 'Text' })).filter(t => /^[\u2800-\u28ff]+$/.test(t.text)).length
  await tight.unmount()
  expect(m).toBe(12)
})

test('memory and CPU are readouts under the power row, with no graph of their own', async ($, on) => {
  const { clock, pane } = paneRig($, on)
  await $.session.start({ cwd: '/tmp', surface: 'terminal', isInteractive: true })
  await clock.advance(3000)
  const ui = await pane()
  const rows = (await ui.findAll({ type: 'Text' })).map(t => t.text).filter(t => /^▌\S+ +\S|^[\u2800-\u28ff]+$/.test(t))
  const pwr = rows.findIndex(t => t.startsWith('▌PWR'))
  expect(rows.slice(pwr, pwr + 3)).toEqual(['▌PWR 80% discharging', '▌MEM 50% :: 0.0/0 GB', '▌CPU 42% :: load 2.42 2.40 2.26'])
  // then RX, TX and TPS, 3 braille rows each over its caption
  expect(rows.slice(pwr + 3).map(t => (t.startsWith('▌') ? t.slice(1, 4) : '~'))).toEqual(['~', '~', '~', 'RX ', '~', '~', '~', 'TX ', '~', '~', '~', 'TPS'])
  await ui.unmount()
})

test('one iostat runs for the session, and the pane shows each second it reports', async ($, on) => {
  const { clock, pane, iostat, ran } = paneRig($, on)
  iostat.runsOn = true
  await $.session.start({ cwd: '/tmp', surface: 'terminal', isInteractive: true })
  await clock.advance(1000)
  const ui = await pane()
  expect(await ui.find({ type: 'Text', text: /CPU 42% :: load 2\.42 2\.40 2\.26/ })).toBeDefined()
  for (const busy of [7, 100, 63]) {
    iostat.write(`  ${busy}  0 ${100 - busy}  1.00 2.00 3.00\n`)
    await clock.advance(1000)
    expect(await ui.find({ type: 'Text', text: new RegExp(`CPU ${busy}% :: load 1\\.00 2\\.00 3\\.00`) })).toBeDefined()
  }
  iostat.write('  8  0 92  1.00 1.00 1.00\n  9  0 91  1.00 1.00 1.00\n') // two at once, as after a stall: the latest counts
  iostat.write('  1  0 99  1.00 1.00 1.00\n', 'stderr') // and what it complains about does not
  await clock.advance(1000)
  expect(await ui.find({ type: 'Text', text: /CPU 9%/ })).toBeDefined()
  await clock.advance(15_000)
  expect(iostat.starts).toEqual(['iostat -d -C -U -n 0 -w 1']) // no terminal or disk columns
  expect(ran.some(argv => argv[0] === 'iostat')).toBe(false)
  await ui.unmount()
})

test('an iostat that ends is started again, and a reading that grows old leaves the pane', async ($, on) => {
  const { clock, pane, iostat } = paneRig($, on)
  iostat.runsOn = true
  await $.session.start({ cwd: '/tmp', surface: 'terminal', isInteractive: true })
  await clock.advance(1000)
  const ui = await pane()
  const cpu = () => ui.find({ type: 'Text', text: /▌CPU/ })
  iostat.write('  9  0 91  1.00 1.00 1.00\n')
  await clock.advance(1000)
  iostat.end()
  await clock.advance(4000)
  expect(iostat.starts).toHaveLength(1) // not at once: one that cannot run would be started over and over
  expect(await ui.find({ type: 'Text', text: /CPU 9%/ })).toBeDefined() // the last reading bridges the gap
  await clock.advance(1000)
  expect(iostat.starts).toHaveLength(2)
  expect(await ui.find({ type: 'Text', text: /CPU 42%/ })).toBeDefined() // and again not the average since boot
  // one that hangs: 20 seconds later its last word is too old to show
  await clock.advance(20_000)
  expect(await cpu()).toBeDefined()
  await clock.advance(2000)
  expect(await cpu()).toBeUndefined()
  iostat.write('  5  0 95  1.00 1.00 1.00\n')
  await clock.advance(1000)
  expect(await ui.find({ type: 'Text', text: /CPU 5%/ })).toBeDefined()
  // gone for good: tried every 5 seconds
  iostat.isMissing = true
  iostat.end()
  await clock.advance(30_000)
  expect(iostat.starts.length).toBe(2 + 6)
  expect(await cpu()).toBeUndefined()
  await ui.unmount()
})

test('rows cut instead of wrapping while the pane narrows, so no graph doubles in height mid-resize', async ($, on) => {
  const { clock, step, pane } = paneRig($, on)
  await $.session.start({ cwd: '/tmp', surface: 'terminal', isInteractive: true })
  await step()
  await clock.advance(3000)
  const ui = await pane()
  const wide = (await ui.findAll({ type: 'Text' })).filter(t => t.text.length === 60 && /^[\u2800-\u28ff▓░]+$/.test(t.text))
  wide.push((await ui.find({ type: 'Text', text: /^ {60}$/ }))!) // the hit bar before a second request
  expect(wide.length).toBe(11) // three graphs of 3 rows, the cache bar and the hit bar
  for (const t of wide) expect(String(t.props.wrap)).toMatch(/^truncate/)
  await ui.unmount()
})

test('a narrow pane shrinks the limit bar and keeps the percentage in view', async ($, on) => {
  const { clock } = paneRig($, on)
  on('session.usage', () => ({
    value: { startedAt: 0, context: { tokens: 0, window: 200_000 }, rateLimits: [{ kind: 'five_hour', percentUsed: 62.5, resetsAt: new Date(72 * 60_000).toISOString() }] },
  }))
  await $.session.start({ cwd: '/tmp', surface: 'terminal', isInteractive: true })
  await clock.advance(1000)
  for (const [cols, width] of [[60, 20], [47, 20], [40, 13], [24, 4]] as const) {
    const ui = await $.ui.mount({ plugin: 'sysmon', surface: 'terminal', component: 'Pane', requestId: 'sysmon', props: { bodyColumns: cols } as never })
    const text = (await ui.find({ type: 'Text', text: /^▌5H/ }))!.text
    expect(text).toMatch(/^▌5H {2}[▓░]+ 62\.5% :: resets 1h12m$/)
    expect(/[▓░]+/.exec(text)![0]).toHaveLength(width)
    expect(text.indexOf('%')).toBeLessThan(cols)
    await ui.unmount()
  }
})

test('an attention line keeps its color where Clawd has no room to say it, since red means a red reading', async ($, on) => {
  const { clock } = paneRig($, on, PLAIN)
  on('agent.list', () => ({ value: [agent({ id: 'a1', description: 'build', type: 'Plan', status: 'failed' })] }))
  await $.session.start({ cwd: '/tmp', surface: 'terminal', isInteractive: true })
  await clock.advance(1000)
  const colors = async (bodyColumns: number, bodyRows: number, isRow: boolean) => {
    const ui = await $.ui.mount({ plugin: 'sysmon', surface: 'terminal', component: 'Pane', requestId: 'sysmon', props: { bodyColumns, scroll: { bodyRows } } as never })
    const texts = await ui.findAll({ type: 'Text' })
    expect([bodyColumns, bodyRows, texts.some(t => t.text === '▌ATTN ')]).toEqual([bodyColumns, bodyRows, isRow])
    const found = texts.filter(t => t.props.color && /agent failed|▌ATTN/.test(t.text)).map(t => t.props.color)
    await ui.unmount()
    return [...new Set(found)]
  }
  expect(await colors(24, 40, false)).toEqual(['#d97757']) // Clawd says it
  expect(await colors(23, 40, true)).toEqual(['#d97757']) // too narrow for Clawd
  expect(await colors(60, 12, true)).toEqual(['#d97757']) // too short
})

test('in a short pane the graphs outlast Clawd', async ($, on) => {
  const { clock, pane } = paneRig($, on, PLAIN)
  await $.session.start({ cwd: '/tmp', surface: 'terminal', isInteractive: true })
  await clock.advance(5000)
  const drawn = async (room: number) => {
    const ui = await pane(room)
    const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text)
    await ui.unmount()
    return { graphs: texts.filter(t => /^[\u2800-\u28ff]+$/.test(t)).length, clawd: texts.some(t => /▘▘ ▝▝/.test(t)) }
  }
  // text rows UP, AGT, PWR, MEM, CPU = 5 and three graphs of a label and a row = 6; Clawd needs 4 more
  expect(await drawn(15)).toEqual({ graphs: 3, clawd: true })
  expect(await drawn(14)).toEqual({ graphs: 6, clawd: false })
  expect(await drawn(11)).toEqual({ graphs: 3, clawd: false })
  expect(await drawn(10)).toEqual({ graphs: 0, clawd: false })
})

test('history fills a graph as wide as a full-width terminal', { timeoutMs: 20_000 }, async ($, on) => {
  const { clock, iostat } = paneRig($, on)
  iostat.isMissing = true // 10 minutes of the other readings are enough to go through
  await $.session.start({ cwd: '/tmp', surface: 'terminal', isInteractive: true })
  await clock.advance(601_000)
  const ui = await $.ui.mount({ plugin: 'sysmon', surface: 'terminal', component: 'Pane', requestId: 'sysmon', props: { bodyColumns: 300 } as never })
  const tx = (await ui.findAll({ type: 'Text', text: /^[\u2800-\u28ff]{300}$/ })).filter(t => t.props.color === '#ff00ff')
  expect(tx[tx.length - 1]!.text).toBe('⣀'.repeat(300)) // flat at the bottom, edge to edge
  await ui.unmount()
})

test('tiles line up whatever the label holds, and a row never outgrows the pane', async () => {
  expect(fit('T8 implement', 13)).toBe('T8 implement ')
  expect(fit('a very long description', 13)).toBe('a very long d')
  expect(fit('修复登录错误', 13)).toBe('修复登录错误 ') // 6 wide characters take 12 cells
  expect(fit('修复登录错误吧', 13)).toBe('修复登录错误 ') // a 7th would need 14
  expect(fit('🚀 ship it', 13)).toBe('🚀 ship it   ') // 2 cells, and never half of its surrogate pair
  expect(fit('two\nlines', 13)).toBe('two lines    ')
  // what a person sees as one character is measured, and cut, as one: [text, its cells]
  for (const [text, cells] of [
    ['แก้ไขบั๊ก', 6], ['हिन्दी', 5], ['تَمَّ', 2], ['e\u0301te\u0301', 3], ['\u1112\u1161\u11ab', 2], // marks and joined letters
    ['🇯🇵', 2], ['👍🏽', 2], ['👨‍👩‍👧', 2], ['🏴󠁧󠁢󠁥󠁮󠁧󠁿', 2], ['❤️', 2], ['1️⃣', 2], ['❤', 1], ['𠮷野', 4],
    ['\u0645\u06cc\u200c\u0631\u0648\u0645', 5], ['a\u20dd', 1], // a joiner between letters, an enclosing circle
  ] as const) {
    expect([text, fit(text, 13)]).toEqual([text, text + ' '.repeat(13 - cells)])
    expect([text, fit(`${'x'.repeat(13 - cells)}${text}x`, 13)]).toEqual([text, 'x'.repeat(13 - cells) + text])
  }
  expect(fit('ab🇯🇵', 3)).toBe('ab ') // never half a flag
  const loop = { at: 0, ttl: 300_000, ctx: 1, read: 0, write: 0, done: false }
  const cache = { ...NOCACHE, loops: { a1: loop, a2: loop }, labels: { a1: 'one', a2: 'two' } }
  for (const row of tiles(cache, 1000, 41).lines) expect(row.map(r => r.text).join('').length).toBeLessThanOrEqual(41)
  // a wide label leaves the next tile where a narrow one does: 21 cells on, its 6 wide characters counted twice
  const wide = tiles({ ...cache, labels: { a1: '修复登录错误', a2: 'two' } }, 1000, 41).lines[0]!
  expect(wide.map(r => r.text)).toEqual(['修复登录错误  ▸ RUN  ', 'two           ▸ RUN'])
})

test('control characters in a detail neither blank the pane nor show', async ($, on) => {
  const { clock, pane } = paneRig($, on)
  const name = '\u001b[1;31merror\u001b[0m: \u001b]8;;https://x.test\u0007build\u001b]8;;\u0007\tfailed\u0000 [x]\n[y]\u009b'
  on('agent.list', () => ({ value: [agent({ id: 'a1', description: 'x', type: 'Plan', status: 'waiting', name })] }))
  await $.session.start({ cwd: '/tmp', surface: 'terminal', isInteractive: true })
  await clock.advance(1000)
  const ui = await pane()
  expect(await ui.find({ type: 'Text', text: /< agent waiting :: error: build failed \[x\] \[y\] *$/ })).toBeDefined()
  await ui.unmount()
  expect(fit('\u001b[31mred\u001b[0m', 5)).toBe('red  ')
})

test('a detail with line breaks stays on one row', async ($, on) => {
  const { clock, pane } = paneRig($, on)
  on('agent.list', () => ({ value: [agent({ id: 'a1', description: 'x', type: 'Plan', status: 'waiting', name: 'line one\nline two' })] }))
  await $.session.start({ cwd: '/tmp', surface: 'terminal', isInteractive: true })
  await clock.advance(1000)
  const ui = await pane()
  expect(await ui.find({ type: 'Text', text: /< agent waiting :: line one line two/ })).toBeDefined()
  await ui.unmount()
})

test('the pane asks for a monospaced face where the surface has others', async ($, on) => {
  const { clock } = paneRig($, on)
  await $.session.start({ cwd: '/tmp', surface: 'terminal', isInteractive: true })
  await clock.advance(1000)
  // the terminal always is, and a Claude Code from before the prop would refuse the whole pane over it
  for (const [surface, mono] of [['terminal', undefined], ['desktop', true], ['vscode', true]] as const) {
    const ui = await $.ui.mount({ plugin: 'sysmon', surface, component: 'Pane', requestId: 'sysmon', props: { bodyColumns: 60 } as never })
    expect((await ui.findAll({ type: 'Box' }))[0]?.props.mono).toBe(mono)
    await ui.unmount()
  }
})

test('/sysmon opens the pane mid-turn, on a dark ground unless the theme is surely dark', async ($, on) => {
  mock.clock(on)
  const commands: unknown[] = []
  const opened: Record<string, unknown>[] = []
  let theme = 'light-daltonized'
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  on('command.register', (_$, e) => (commands.push(e), { value: { command: e.name } }))
  on('ui.open', (_$, e) => (opened.push({ ...e }), { value: { isPlaced: true as const } }))
  on('config.list', () => ({
    value: [{ key: 'theme', label: 'Theme', kind: 'choice', value: theme, provider: { plugin: 'engine', tier: 'core' }, isLocked: false }] as never,
  }))
  await $.session.start({ cwd: '/tmp', surface: 'terminal', isInteractive: true })
  expect(commands[0]).toMatchObject({ name: 'sysmon', immediate: true })
  expect(opened[0]).toMatchObject({ id: 'sysmon', backgroundColor: '#101010' })
  // auto may be following a light terminal, and a custom theme may have a light base
  for (const [value, backgroundColor] of [['dark', undefined], ['dark-ansi', undefined], ['light', '#101010'], ['auto', '#101010'], ['custom:paper', '#101010']] as const) {
    theme = value
    expect(await $.command.run({ command: 'sysmon', args: '' } as never)).toMatchObject({ text: 'Sysmon online.' })
    expect([value, opened[opened.length - 1]!.backgroundColor]).toEqual([value, backgroundColor])
  }
})

test('without the macOS tools the pane still draws everything else', async ($, on) => {
  const clock = mock.clock(on)
  on('process.run', () => {
    throw new Error('ENOENT')
  })
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  on('command.register', (_$, e) => ({ value: { command: e.name } }))
  on('ui.open', () => ({ value: { isPlaced: true as const } }))
  on('turn.step', async function* (_$, e) {
    yield { kind: 'text' as const, text: 'x'.repeat(400), index: 0 } as never
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn' as const, usage: use(0, 1_000, '5m') }
  })
  await $.session.start({ cwd: '/tmp', surface: 'terminal', isInteractive: true })
  await clock.advance(1000)
  const s = $.turn.step({ turnId: 't', index: 0, model: 'claude-opus-5-5', messageCount: 3 })
  for await (const _ of s);
  await clock.advance(1000)
  const ui = await $.ui.mount({ plugin: 'sysmon', surface: 'terminal', component: 'Pane', requestId: 'sysmon', props: { bodyColumns: 60 } as never })
  expect(await ui.find({ type: 'Text', text: /TPS.*~100 tok\/s/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /CACHE.*WARM/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /RX.*0 B\/s/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /▌(MEM|CPU|PWR)/ })).toBeUndefined()
  await ui.unmount()
})

test('a missed reading leaves memory as it was and is no network spike when the counters come back', async ($, on) => {
  const clock = mock.clock(on)
  let n = 0
  const run = (stdout: string) => ({ value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
  on('process.run', (_$, e) => {
    if (e.argv[0] === 'vm_stat' && n > 2) throw new Error('timed out')
    if (e.argv[0] === 'netstat' && ++n === 2) throw new Error('timed out')
    return run(e.argv[0] === 'netstat' ? NET : e.argv[0] === 'sysctl' ? '131072' : e.argv[0] === 'vm_stat' ? VM : '')
  })
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  on('command.register', (_$, e) => ({ value: { command: e.name } }))
  on('ui.open', () => ({ value: { isPlaced: true as const } }))
  await $.session.start({ cwd: '/tmp', surface: 'terminal', isInteractive: true })
  await clock.advance(4000)
  const ui = await $.ui.mount({ plugin: 'sysmon', surface: 'terminal', component: 'Pane', requestId: 'sysmon', props: { bodyColumns: 60 } as never })
  expect(await ui.find({ type: 'Text', text: /RX.*0 B\/s :: peak 1\.0 KB\/s/ })).toBeDefined() // the scale's floor: no traffic seen
  expect(await ui.find({ type: 'Text', text: /MEM.*50% ::/ })).toBeDefined()
  await ui.unmount()
})

test('a clean exit removes its heartbeat', async ($, on) => {
  const { ran } = paneRig($, on)
  on('session.end', (_$, e) => ({ sessionId: e.sessionId }))
  on('env.get', () => ({ value: '/h' }))
  await $.session.start({ cwd: '/tmp', surface: 'terminal', isInteractive: true })
  await $.session.end({ reason: 'other', sessionId: 'me' } as never)
  expect(ran[ran.length - 1]).toEqual(['rm', '-f', '/h/.claude/sysmon/me.json'])
})

test('after a /clear the heartbeat follows the session to its new id, and the uptime comes back', async ($, on) => {
  const { clock, pane } = paneRig($, on)
  let id = 'old'
  let files: Record<string, string> = {}
  on('env.get', () => ({ value: '/h' }))
  on('session.id', () => ({ value: id }))
  on('session.end', (_$, e) => ({ sessionId: e.sessionId }))
  on('fs.write', (_$, e) => ((files[e.path] = e.text), { value: undefined }))
  let startedAt = 1_000
  on('session.usage', () => ({ value: { startedAt, rateLimits: [], context: { tokens: 0, window: 200_000 } } }))
  await $.session.start({ cwd: '/tmp', surface: 'terminal', isInteractive: true })
  await clock.advance(66_000)
  expect(Object.keys(files)).toEqual(['/h/.claude/sysmon/old.json'])
  // what a /clear does: the session ends under its old id, goes on under another, and starts its figures over
  await $.session.end({ reason: 'clear', sessionId: 'old' } as never)
  id = 'new'
  startedAt = 66_000
  files = {}
  await clock.advance(120_000) // 2 minutes into the new session, 3 since the old one started
  expect(Object.keys(files)).toEqual(['/h/.claude/sysmon/new.json'])
  const ui = await pane()
  expect(await ui.find({ type: 'Text', text: /UP.*2m/ })).toBeDefined()
  await ui.unmount()
})

test('a missed network reading adds no point, so steady traffic shows no dip', async ($, on) => {
  const { clock, pane, net } = paneRig($, on)
  net.perRead = 2048
  await $.session.start({ cwd: '/tmp', surface: 'terminal', isInteractive: true })
  await clock.advance(3000)
  net.isDown = true
  await clock.advance(1000)
  const ui = await pane()
  expect(await ui.find({ type: 'Text', text: /RX.*2\.0 KB\/s :: peak 2\.0 KB\/s/ })).toBeDefined()
  net.isDown = false
  await clock.advance(2000)
  expect(await ui.find({ type: 'Text', text: /RX.*2\.0 KB\/s :: peak 2\.0 KB\/s/ })).toBeDefined()
  // the line: up from the first sample, which has nothing to compare with, then flat at the top
  const top = (await ui.findAll({ type: 'Text', text: /^[\u2800-\u28ff]{60}$/ }))[0]!.text
  expect(top.replace(/^\u2800+/, '')).toMatch(/^[⢸⡏⠉]{2,3}$/)
  await ui.unmount()
})

test('runs each macOS tool with no name lookups and no output the pane does not use', async ($, on) => {
  const { clock, ran } = paneRig($, on)
  await $.session.start({ cwd: '/tmp', surface: 'terminal', isInteractive: true })
  await clock.advance(1000)
  expect([...new Set(ran.map(argv => argv.join(' ')))].sort()).toEqual([
    'hostname -s',
    'netstat -ibn', // without -n, netstat asks DNS for the name of every address
    'pmset -g batt',
    'pmset -g therm',
    'sysctl -n hw.memsize',
    'vm_stat',
  ]) // and no `kill`: there is no other session to ask about
})

test('a Mac without a battery is not asked about its thermal state', async ($, on) => {
  const { clock, ran, power } = paneRig($, on)
  power.batt = "Now drawing from 'AC Power'\n"
  await $.session.start({ cwd: '/tmp', surface: 'terminal', isInteractive: true })
  await clock.advance(6000)
  expect(ran.filter(argv => argv[0] === 'pmset').map(argv => argv[2])).toEqual(['batt', 'batt'])
})

test('an answered permission prompt leaves the pane at once, not when the turn ends', async ($, on) => {
  const { clock, pane } = paneRig($, on)
  const written: Record<string, string> = {}
  on('env.get', () => ({ value: '/h' }))
  on('session.id', () => ({ value: 'me' }))
  on('fs.write', (_$, e) => ((written[e.path] = e.text), { value: undefined }))
  on('classic.Notification', () => ({}))
  on('session.state', (_$, e) => ({ status: e.status }))
  await $.session.start({ cwd: '/tmp', surface: 'terminal', isInteractive: true })
  await clock.advance(1000)
  const ui = await pane()
  const asks = () => ui.find({ type: 'Text', text: /< this session :: Claude needs your permission/ })
  await $.session.state({ status: 'waiting', waitingFor: 'permission prompt' })
  await $.classic.Notification({ notification_type: 'permission_prompt', message: 'Claude needs your permission to use Bash' } as never)
  expect(await asks()).toBeDefined()
  await $.session.state({ status: 'waiting', waitingFor: 'input needed' }) // still waiting, on something else
  expect(await asks()).toBeDefined()
  await $.session.state({ status: 'busy' }) // approved: the turn goes on
  expect(await asks()).toBeUndefined()
  await clock.advance(5000)
  expect(JSON.parse(written['/h/.claude/sysmon/me.json']!).prompt).toBe('') // so the other sessions drop it too
  await ui.unmount()
})

test('an agent held by its own work is not reported as waiting on the person', async ($, on) => {
  const { clock, pane } = paneRig($, on)
  const a = (id: string, status: AgentInfo['status'], more: Partial<AgentInfo> = {}) => agent({ id, description: id, type: 'Plan', status, ...more })
  let agents = [
    a('grandparent', 'waiting'), a('parent', 'waiting', { parentId: 'grandparent' }), a('child', 'running', { parentId: 'parent' }),
    a('starter', 'waiting'), a('starting', 'pending', { parentId: 'starter' }),
    a('shell-owner', 'waiting', { taskStatus: 'completed' }), // its turn ended; a background command holds it
  ]
  on('agent.list', () => ({ value: agents }))
  await $.session.start({ cwd: '/tmp', surface: 'terminal', isInteractive: true })
  await clock.advance(1000)
  const ui = await pane()
  expect(await ui.find({ type: 'Text', text: /agent waiting/ })).toBeUndefined()
  // a plan to approve is for the person: named once, by the agent that asks, not by the ones above it
  agents = [a('lead', 'waiting'), a('planner', 'waiting', { parentId: 'lead' }), a('done', 'completed', { parentId: 'planner' })]
  await clock.advance(5000)
  expect(await ui.find({ type: 'Text', text: /< agent waiting :: planner/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /agent waiting :: lead/ })).toBeUndefined()
  await ui.unmount()
})

test('a red reading that goes missing and comes back, as after a /clear, notifies once', async ($, on) => {
  const { clock, power } = paneRig($, on)
  const notes: string[] = []
  on('ui.notify', (_$, e) => (notes.push(e.text), { value: { isSent: true as const, channel: 'terminal_bell' } }))
  let limits: unknown[] = [{ kind: 'five_hour', percentUsed: 94 }]
  on('session.usage', () => ({ value: { startedAt: 0, rateLimits: limits, context: { tokens: 0, window: 200_000 } } }) as never)
  power.batt = '\t12%; discharging; 0:40 remaining'
  await $.session.start({ cwd: '/tmp', surface: 'terminal', isInteractive: true })
  await clock.advance(1000)
  expect(notes.sort()).toEqual(['5H in the red', 'PWR in the red'])
  limits = []
  power.batt = "Now drawing from 'AC Power'\n"
  await clock.advance(5000)
  limits = [{ kind: 'five_hour', percentUsed: 95 }]
  power.batt = '\t11%; discharging; 0:35 remaining'
  await clock.advance(5000)
  expect(notes).toHaveLength(2)
  // a real recovery arms it again
  limits = [{ kind: 'five_hour', percentUsed: 3 }]
  await clock.advance(5000)
  limits = [{ kind: 'five_hour', percentUsed: 91 }]
  await clock.advance(5000)
  expect(notes).toEqual(['5H in the red', 'PWR in the red', '5H in the red'])
})

test('a netstat that stalls draws no false peak, and the rest of the pane goes on', async ($, on) => {
  const { clock, pane, step, net, ran } = paneRig($, on)
  const second = async () => {
    net.bytes += 2048 // steady traffic, whether or not anyone reads the counter
    await clock.advance(1000)
  }
  await $.session.start({ cwd: '/tmp', surface: 'terminal', isInteractive: true })
  for (let i = 0; i < 3; i++) await second()
  await step()
  let answer = () => {}
  net.held = new Promise(resolve => (answer = resolve))
  const before = ran.filter(argv => argv[0] === 'netstat').length
  for (let i = 0; i < 4; i++) await second()
  expect(ran.filter(argv => argv[0] === 'netstat').length).toBe(before + 1) // and no pile of them
  const ui = await pane()
  expect(await ui.find({ type: 'Text', text: /CACHE.*59:56 left/ })).toBeDefined()
  net.held = undefined
  answer()
  await clock.advance(0) // it reads the counter now, before the next second's traffic
  for (let i = 0; i < 2; i++) await second()
  expect(await ui.find({ type: 'Text', text: /RX.*2\.0 KB\/s :: peak 2\.0 KB\/s/ })).toBeDefined()
  await ui.unmount()
})

test('a failed battery or session reading keeps the last one for 20 seconds', async ($, on) => {
  const { clock, pane, power } = paneRig($, on)
  const notes: string[] = []
  on('ui.notify', (_$, e) => (notes.push(e.text), { value: { isSent: true as const, channel: 'terminal_bell' } }))
  on('env.get', () => ({ value: '/h' }))
  on('session.id', () => ({ value: 'me' }))
  on('fs.write', () => ({ value: undefined }))
  let isListable = true
  on('fs.list', (_$, e) => {
    if (!isListable) throw new Error('EMFILE')
    return { value: e.path?.endsWith('sessions') ? [{ name: '2.json', kind: 'file' as const, size: 1, mtimeMs: 0, isLink: false }] : [] }
  })
  on('fs.read', (_$, e) => ({
    value: JSON.stringify(e.path.endsWith('2.json') ? { pid: 2, sessionId: 'aaa', name: 'bennu', status: 'busy' } : { at: 0, running: 2, attn: ['agent waiting :: planner'], prompt: '' }),
  }))
  power.batt = '\t12%; discharging; 0:40 remaining'
  power.therm = '\tCPU_Speed_Limit \t= 60'
  await $.session.start({ cwd: '/tmp', surface: 'terminal', isInteractive: true })
  await clock.advance(1000)
  const ui = await pane()
  const rows = async () => [
    !!(await ui.find({ type: 'Text', text: /PWR.*12% discharging :: THROTTLED/ })),
    !!(await ui.find({ type: 'Text', text: /AGT.*2 running :: 1 sessions, 1 busy/ })),
    !!(await ui.find({ type: 'Text', text: /< agent waiting :: planner @ bennu/ })),
  ]
  expect(await rows()).toEqual([true, true, true])
  power.therm = '' // pmset answers about the battery and not about the heat
  await clock.advance(5000)
  expect(await rows()).toEqual([true, true, true])
  power.batt = ''
  isListable = false
  await clock.advance(20_000)
  expect(await rows()).toEqual([true, true, true])
  await clock.advance(5000) // after that they are too old to show
  expect(await rows()).toEqual([false, false, false])
  expect(notes).toEqual(['PWR in the red'])
  await ui.unmount()
})
