import type { Frame, Prop } from './clawd'
import { AMBER, BLUE, CYAN, MAGENTA, ORANGE, PINK, RED } from './colors'

const WHITE = '#f4f4f4'
const GREEN = '#1fa84f'
const PURPLE = '#9a4dff'
const BROWN = '#8b4a1f'
const YELLOW = '#ffcf33'
const GOLD = '#d9a520'
const SHADE = '#16161d'
const NAVY = '#3d4080'
const STEEL = '#9fb0c3'

export const HOLIDAYS = [
  'newyear', 'valentines', 'birthday', 'piday', 'stpatricks', 'aprilfools', 'easter', 'maythe4th', 'pride', 'july4', 'laborday',
  'pirate', 'halloween', 'dayofthedead', 'thanksgiving', 'hanukkah', 'christmas',
] as const
export type Holiday = (typeof HOLIDAYS)[number]

export const pick = <T,>(xs: readonly T[], i: number) => xs[Math.floor(i) % xs.length]!

// Days since 1970 of a date; a month past the year's end or before its start is the next or the last year's
const day = (year: number, month: number, date: number) => Date.UTC(year, month - 1, date) / 86_400_000

// The nth weekday (0 is Sunday) of a month. Day 0 was a Thursday.
const nth = (n: number, weekday: number, year: number, month: number) => {
  const first = day(year, month, 1)
  return first + ((weekday - first - 4) % 7 + 7) % 7 + (n - 1) * 7
}

// Easter Sunday in the Gregorian calendar (the anonymous algorithm, from Meeus)
export const easter = (year: number) => {
  const a = year % 19
  const b = Math.floor(year / 100)
  const c = year % 100
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7
  const m = Math.floor((a + 11 * h + 22 * l) / 451)
  const n = h + l - 7 * m + 114
  return day(year, Math.floor(n / 31), (n % 31) + 1)
}

const HEBREW = new Intl.DateTimeFormat('en-u-ca-hebrew', { timeZone: 'UTC', month: 'long', day: 'numeric' })
const is25Kislev = (today: number) => {
  const parts = HEBREW.formatToParts(new Date(today * 86_400_000))
  return parts.some(p => p.type === 'month' && p.value === 'Kislev') && parts.some(p => p.type === 'day' && p.value === '25')
}

// This computer's own date at a moment (ms), `later` hours on
const dateAt = (at: number, later = 0) => {
  const date = new Date(at + later * 3_600_000)
  return { year: date.getFullYear(), month: date.getMonth() + 1, today: day(date.getFullYear(), date.getMonth() + 1, date.getDate()) }
}

// The night of Hanukkah, 1 to 8, or 0. A night's candles are lit as its evening begins, here at 6, and count until the next.
export const nightOf = (at: number) => {
  const { today } = dateAt(at, 6)
  return [1, 2, 3, 4, 5, 6, 7, 8].find(night => is25Kislev(today - night + 1)) ?? 0
}

// The holiday at a moment, by this computer's own date: the first that fits, so a day comes before a season
export const holidayOf = (at: number): Holiday | undefined => {
  const { year, month, today } = dateAt(at)
  const labor = nth(1, 1, year, 9)
  const thanks = nth(4, 4, year, 11)
  const isIn = (from: number, to = from) => today >= from && today <= to
  const calendar: [Holiday, boolean][] = [
    ['newyear', isIn(day(year, 12, 31)) || isIn(day(year, 1, 1))],
    ['valentines', isIn(day(year, 2, 14))],
    ['birthday', isIn(day(year, 2, 24))],
    ['piday', isIn(day(year, 3, 14))],
    ['aprilfools', isIn(day(year, 4, 1))],
    ['maythe4th', isIn(day(year, 5, 4))],
    ['pirate', isIn(day(year, 9, 19))],
    ['stpatricks', isIn(day(year, 3, 15), day(year, 3, 17))],
    ['easter', isIn(easter(year) - 7, easter(year) + 1)],
    ['pride', month === 6],
    ['july4', isIn(day(year, 7, 1), day(year, 7, 5))],
    ['laborday', isIn(labor - 3, labor)],
    ['halloween', isIn(day(year, 10, 20), day(year, 10, 31))],
    ['dayofthedead', isIn(day(year, 11, 1), day(year, 11, 2))],
    ['thanksgiving', isIn(thanks - 3, thanks + 3)],
    // Hanukkah often falls in the Santa hat's weeks, and takes its nights from them: Christmas keeps its eve and its day
    ['christmas', isIn(day(year, 12, 24), day(year, 12, 25))],
    ['hanukkah', (month > 10 || month === 1) && nightOf(at) > 0],
    ['christmas', isIn(day(year, 12, 10), day(year, 12, 31)) || isIn(day(year, 1, 1), day(year, 1, 6))],
  ]
  return calendar.find(([, isOn]) => isOn)?.[0]
}

// What Clawd wears, in pixels (two by two to a cell), from two pixels over the usual box down: the head starts on the
// fifth line. `behind` shows only past the body. A cell holds two colors at most, or one where the pane shows through,
// at each height that a jump gives it.
const INK: Record<string, string> = { R: RED, W: WHITE, G: GREEN, A: AMBER, O: ORANGE, P: PURPLE, B: BLUE, K: PINK, N: BROWN, Y: YELLOW, C: CYAN, M: MAGENTA, D: GOLD, S: SHADE, V: NAVY }
type Pixels = (string | undefined)[][]
// `hold` is in hand while the hands are free
export type Costume = { front: Pixels; behind: Pixels; hold?: Prop[]; isUpsideDown?: boolean }
const costume = (front: string[], behind: string[] = [], more: Partial<Costume> = {}): Costume => ({
  front: front.map(row => [...row].map(c => INK[c])), behind: behind.map(row => [...row].map(c => INK[c])), ...more,
})

// A menorah with as many candles lit as nights have come, from the right, and the one in the middle that lights them
const menorah = (night: number) => {
  const flames = [0, 1, 2, 3, 4, 5, 6, 7].map(i => (i >= 8 - night ? 'O' : ' '))
  const line = (side: (i: number) => string, middle: string) => ` ${[0, 1, 2, 3].map(side).join(' ')} ${middle} ${[4, 5, 6, 7].map(side).join(' ')}`
  return costume([line(() => ' ', 'O'), line(i => flames[i]!, 'D'), line(() => 'D', 'D'), ' DDDDDDDDDDDDDDDDD'])
}

const COSTUMES: Record<Exclude<Holiday, 'hanukkah'>, Costume> = {
  // A striped party hat
  newyear: costume(['        YY', '       MMMM', '      CCCCCC', '    MMMMMMMMMM']),
  // A shiny heart on the head, and a blush
  valentines: costume(['      RR  RR', '     RKRRRRRR', '      RRRRRR', '        RR', '', '', '      KK  KK']),
  // A cake with a candle
  birthday: costume(['        YY', '        WW', '      KKKKKK', '    WWWWWWWWWW']),
  // The letter itself
  piday: costume(['', '   CCCCCCCCCCCC', '     CC    CC', '     CC    CCC']),
  aprilfools: costume([], [], { isUpsideDown: true }),
  // A hooded robe, and a sword of light
  maythe4th: costume(['', '', '', '    NNNNNNNNNN', '   NNNNNNNNNNNN', '   N          N', '   N          N', '   NNNNNNNNNNNN'], [], {
    hold: [{ row: 0, col: 9, text: '▌', color: GREEN }, { row: 1, col: 9, text: '▌', color: GREEN }, { row: 2, col: 9, text: '▘', color: STEEL }],
  }),
  // The colors of the flag
  pride: costume(['', '', '  RROOYYYGGGBBPP', '  RROOYYYGGGBBPP']),
  // A captain's hat and a patch on one eye
  pirate: costume(['', '      VVVVVV', '   VVVVVWWVVVVV', ' DDDDDDDDDDDDDDDD', '      SS', '    SSS']),
  // A sugar skull with marigolds
  dayofthedead: costume(['', '', '    YY  YY  YY', '    OOOOOOOOOO', '   WKKWWWWWWKKW', '   WK WWWWWW KW', '   WWWWWSSWWWWW', '   WWSWSWWWSWSW']),
  // A red hat with a white trim, its bobble hanging to the side
  christmas: costume(['', '      RRRRRR', '    RRRRRRRRRRWW', '   WWWWWWWWWWWW']),
  // A green top hat with a gold buckle
  stpatricks: costume(['', '    GGGGGGGGGG', '    GGGGGGGGGG', '  GGGGGGAAGGGGGG']),
  // Ears, and a pink nose
  easter: costume(['', '    WW      WW', '    WK      KW', '    WW      WW', '', '', '        KK']),
  // Stripes over a blue band with a star
  july4: costume(['', '    RRWWRRWWRR', '    RRWWRRWWRR', '  WWBBBBWWBBBBWW']),
  // A hard hat
  laborday: costume(['', '', '    YYYYWWYYYY', '  YYYYYYWWYYYYYY']),
  // A witch's hat, and eyes that glow
  halloween: costume(['        PP', '       PPPP', '      PPPPPP', '  PPPPPPOOPPPPPP', '', '     A      A']),
  // A turkey's tail, beak and wattle
  thanksgiving: costume(
    ['', '', '', '', '', '        AA', '        RR'],
    ['      RRAARR', '    OORRAARROO', '  NNOORRAARROONN', 'NNNNOORRAARROONNNN', 'NN              NN'],
  ),
}

export const costumeOf = (holiday: Holiday, at: number) => (holiday === 'hanukkah' ? menorah(nightOf(at) || 8) : COSTUMES[holiday])

// The flag's stripes, a pair to a row, which trail behind on a trip
export const RAINBOW = [[RED, ORANGE], [YELLOW, GREEN], [BLUE, PURPLE]] as const

// Where a juggled thing is, from one hand over the head to the other and back
export const ARC = [[1, 0], [0, 1], [0, 3], [0, 5], [0, 7], [1, 8], [0, 7], [0, 5], [0, 3], [0, 1]] as const
export const juggled = (f: number, things: readonly [text: string, color: string][]): Prop[] => things.map(([text, color], i) => {
  const [row, col] = pick(ARC, f + (i * ARC.length) / things.length)
  return { row, col, text, color, isOverhead: !row }
})

// Bits that fall past Clawd, or rise
const drifting = (f: number, things: readonly [text: string, color: string][], isRising = false): Prop[] =>
  [0, 3, 9, 11, 6, 8].map((col, i) => {
    const [text, color] = pick(things, i)
    const fallen = (Math.floor(f / 2) + i * 3) % 5
    return { row: (isRising ? 4 - fallen : fallen) - 1, col, text, color, isBehind: true }
  })

// The act that takes the top hat's turn
export const PARTY: Record<Holiday, (f: number, at: number) => Frame> = {
  newyear: (f, at) => {
    const { year, month } = dateAt(at)
    return { pose: f % 8 < 4 ? 'arms' : 'idle', dy: f % 2, say: f % 12 < 5 ? 'happy' : `${month === 12 ? year + 1 : year}!`, props: drifting(f, [['*', YELLOW], ['·', CYAN], ['*', MAGENTA], ['·', WHITE]]) }
  },
  valentines: f => ({ pose: f % 8 < 4 ? 'armLeft' : 'armRight', say: f < 8 ? '' : 'xoxo', props: drifting(f, [['♥', RED], ['♥', PINK]], true) }),
  birthday: (f, at) => ({ pose: f % 4 < 2 ? 'arms' : 'idle', dy: f % 2, say: f < 6 ? '' : `${Math.max(0, dateAt(at).year - 2025)} today!`, props: drifting(f, [['·', PINK], ['*', YELLOW], ['·', CYAN]]) }),
  piday: f => ({ pose: 'idle', say: f < 8 ? '' : '3.14159', props: juggled(f, [['3', AMBER], ['1', PINK], ['4', CYAN]]) }),
  aprilfools: f => ({ pose: pick(['left', 'right', 'idle', 'blink'] as const, f / 3), say: f < 12 ? '' : 'what?' }),
  maythe4th: f => {
    const isHigh = f % 8 < 3
    const swing: Prop[] = isHigh ? [{ row: 1, col: 9, text: '/', color: GREEN }, { row: 0, col: 10, text: '/', color: GREEN }]
      : f % 8 < 5 ? [{ row: 2, col: 9, text: '▀▀▀', color: GREEN }] : [{ row: 2, col: 9, text: '\\', color: GREEN }, { row: 3, col: 10, text: '\\', color: GREEN }]
    return { pose: isHigh ? 'armRight' : 'idle', say: f % 8 > 2 && f % 8 < 6 ? 'vwoom' : '', props: swing }
  },
  pride: f => ({ pose: pick(['armLeft', 'armLeft', 'arms', 'arms', 'armRight', 'armRight', 'arms', 'arms'] as const, f), dy: pick([0, 1, 1, 2], f), say: f < 8 ? '' : 'pride!', props: drifting(f, [['♥', RED], ['♥', ORANGE], ['♥', YELLOW], ['♥', GREEN], ['♥', BLUE], ['♥', PURPLE]], true) }),
  pirate: f => ({ pose: f % 8 < 4 ? 'left' : 'right', dy: f % 8 < 4 ? 0 : 1, say: f % 12 < 5 ? '' : 'arrr', props: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map(col => ({ row: 3, col, text: (col + Math.floor(f / 2)) % 3 ? '~' : ' ', color: BLUE, isBehind: true })) }),
  dayofthedead: f => ({ pose: f % 8 < 4 ? 'armLeft' : 'armRight', dy: f % 2, say: f < 8 ? '' : 'viva!', props: drifting(f, [['*', ORANGE], ['·', YELLOW]]) }),
  hanukkah: f => ({
    pose: f % 6 < 3 ? 'left' : 'right', say: f < 16 ? '' : 'gimel!', // the best side for a dreidel to land on
    props: [{ row: 2, col: 10, text: '▗', color: WHITE }, { row: 3, col: 9, text: pick([' ▜▘', ' ▐▌', ' ▝▛', ' ▐▌'], f), color: pick([BLUE, WHITE], f / 2) }],
  }),
  christmas: f => ({ pose: f % 8 < 4 ? 'arms' : 'idle', dy: f % 2, say: f < 6 ? '' : 'ho ho ho', props: drifting(f, [['*', WHITE], ['·', WHITE]]) }),
  stpatricks: f => ({
    pose: f % 4 < 2 ? 'armLeft' : 'armRight', dy: f % 2, say: f % 8 < 4 ? '' : 'lucky!',
    props: [{ row: f % 4 < 2 ? 1 : 0, col: f % 4 < 2 ? 10 : 11, text: '♣', color: GREEN }],
  }),
  easter: f => {
    const [pose, dy] = pick([['crouch', 0], ['idle', 1], ['idle', 2], ['idle', 1]] as const, f)
    return { pose, dy, say: f % 8 < 4 ? '' : 'hop hop', props: [PINK, YELLOW].map((color, i) => ({ row: 3, col: 10 + i, text: '●', color })) }
  },
  july4: f => ({
    pose: f % 6 < 3 ? 'idle' : 'arms', say: f % 6 < 3 ? '' : 'boom!',
    props: [[0, 10, RED], [-1, 0, WHITE], [1, 11, BLUE]].map(([row, col, color], i) => ({
      row: row as number, col: col as number, color: color as string, text: pick(['.', '·', '*', '✶', '*', ' '], f + i * 2), isBehind: true,
    })),
  }),
  laborday: f => ({
    pose: 'blink', say: f % 12 < 8 ? 'day off' : 'ahh',
    props: [{ row: 2, col: 9, text: '█▛', color: WHITE }, { row: 1, col: 9, text: pick(['(', ')'], f / 2), color: WHITE }],
  }),
  halloween: f => ({
    pose: f % 10 < 5 ? 'crouch' : 'arms', dy: f % 10 < 5 ? 0 : 1, say: f % 10 < 5 ? '' : 'boo!',
    props: [{ row: f % 4 < 2 ? 0 : 1, col: 9, text: f % 2 ? '^v^' : '-v-', color: PURPLE, isBehind: true }],
  }),
  thanksgiving: f => ({ pose: f % 4 < 2 ? 'left' : 'right', dy: f % 2, say: f % 8 < 4 ? '' : 'gobble' }),
}
