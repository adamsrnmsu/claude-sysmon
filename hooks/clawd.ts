import type { Samples } from '../types'
import { AMBER, BLUE, CYAN, DIM, PINK } from './colors'
import { type Costume, costumeOf, type Holiday, juggled, PARTY, pick, RAINBOW } from './holidays'

const CLAY = '#d97757'
const HAT = '#b0b0ff'
const WOOD = '#a0522d'
const LEAF = '#7ccf5a'
const SHADE = '#16161d'
const WHITE = '#f4f4f4'
const STEEL = '#9fb0c3'

// Clawd, Claude Code's mascot: a row for a hat or a raised flower, then three of Clawd
const CLAWD = {
  idle: ['          ', ' ▐▛███▜▌  ', '▝▜█████▛▘ ', '  ▘▘ ▝▝   '],
  blink: ['          ', ' ▐█████▌  ', '▝▜█████▛▘ ', '  ▘▘ ▝▝   '],
  reach: ['          ', ' ▐▛███▜▌  ', '▝▜█████▛  ', '  ▘▘ ▝▝   '],
  flower: ['          ', ' ▐▛███▜▌  ', '▝▜█████▛▘✿', '  ▘▘ ▝▝   '],
  bloom: ['        ✿ ', ' ▐▛███▜▌▐ ', '▝▜█████▛▘ ', '  ▘▘ ▝▝   '],
  hat: ['  ▄███▄   ', ' ▐▛███▜▌  ', '▝▜█████▛▘ ', '  ▘▘ ▝▝   '],
  tip: ['   ▄███▄  ', ' ▐▛███▜▌▝ ', '▝▜█████▛  ', '  ▘▘ ▝▝   '],
  // Trips: in a canoe, the paddle one side then the other; a hop, all of Clawd a row up
  canoe: ['          ', ' ▐▛███▜▌  ', '▝▜█████▛▘/', '▝▀▀▀▀▀▀▀▀▘'],
  stroke: ['          ', ' ▐▛███▜▌  ', '▝▜█████▛▘\\', '▝▀▀▀▀▀▀▀▀▘'],
  hop: [' ▐▛███▜▌  ', '▝▜█████▛▘ ', '  ▘▘ ▝▝   ', '          '],
  // Acts: eyes to a side, an arm or both up, a hand down on the keys, knees bent
  left: ['          ', ' ▐▜██▛█▌  ', '▝▜█████▛▘ ', '  ▘▘ ▝▝   '],
  right: ['          ', ' ▐█▜██▛▌  ', '▝▜█████▛▘ ', '  ▘▘ ▝▝   '],
  armLeft: ['          ', '▚▐▛███▜▌  ', ' ▜█████▛▘ ', '  ▘▘ ▝▝   '],
  armRight: ['          ', ' ▐▛███▜▌▞ ', '▝▜█████▛  ', '  ▘▘ ▝▝   '],
  arms: ['          ', '▚▐▛███▜▌▞ ', ' ▜█████▛  ', '  ▘▘ ▝▝   '],
  keyLeft: ['          ', ' ▐▛███▜▌  ', '▗▟█████▛▘ ', '          '],
  keyRight: ['          ', ' ▐▛███▜▌  ', '▝▜█████▙▖ ', '          '],
  crouch: ['          ', '          ', ' ▐▛███▜▌  ', '▝▜█████▛▘ '],
}
type Pose = keyof typeof CLAWD

// Something Clawd holds or wears: text at a row and column of the box, over whatever is there. What goes over the head
// goes over a hat too; what is behind shows only past the body.
export type Prop = { row: number; col: number; text: string; color: string; on?: string; isOverhead?: boolean; isBehind?: boolean }
// One moment of an act. dx and dy move the body by half cells, right and up.
export type Frame = { pose: Pose; say?: string; dx?: number; dy?: number; props?: Prop[] }

// The block characters by the quarters they fill: 1 top left, 2 top right, 4 bottom left, 8 bottom right
const BLOCKS = ' ▘▝▀▖▌▞▛▗▚▐▜▄▙▟█'
const QUARTERS = [0, 1, 2, 3]

type Cell = { ch: string; color: string; on?: string }
type Pixel = string | undefined

// A cell from its quarters: one color on the pane's ground, or two where they fill it. A color too many gives way.
export const cellOf = (pixels: readonly Pixel[]): Cell => {
  const count = (color: Pixel) => pixels.filter(p => p === color).length
  const [main, other] = [...new Set(pixels.filter((p): p is string => !!p))].sort((a, b) => count(b) - count(a))
  if (!main) return { ch: ' ', color: CLAY }
  const block = (isIn: (p: Pixel) => boolean) => BLOCKS[QUARTERS.reduce((n, q) => n | (isIn(pixels[q]) ? 1 << q : 0), 0)]!
  return other && pixels.every(Boolean) ? { ch: block(p => p === other), color: other, on: main } : { ch: block(Boolean), color: main }
}

export const FPS = 4 // frames a second while Clawd moves
const ACT = 7 // seconds an act takes
const TURN = 11 // seconds from one act to the next

// Sunglasses: a bar across the eyes and two neon lenses under it, a glint on one of their cells
const shades = (row: number, glint?: number): Prop[] => [
  { row, col: 2, text: '▄▄▄▄▄', color: row ? SHADE : STEEL, on: row ? CLAY : undefined },
  ...[2, 3, 5, 6].map(col => ({ row: row + 1, col, text: '▀', color: col === glint ? WHITE : CYAN, on: CLAY })),
]

const barbell = (row: number): Prop[] => [
  { row, col: 1, text: '▄▄▄▄▄▄▄', color: STEEL, on: row === 2 ? CLAY : undefined, isOverhead: !row },
  { row, col: 0, text: '█', color: DIM, isOverhead: !row }, { row, col: 8, text: '█', color: DIM, isOverhead: !row },
]

// Typing, while Claude writes: a hand on the keys, then the other, and the key that it hits
const typing = (f: number): Frame => ({
  pose: f % 2 ? 'keyRight' : 'keyLeft',
  props: [{ row: 3, col: 0, text: '▐▒▒▒▒▒▒▒▌', color: DIM }, { row: 3, col: pick([1, 6, 2, 5, 3, 7], f), text: '█', color: CYAN }],
})

// What Clawd does to pass the time, in turn: each act by its frame, from 0
export const ACTS: Record<string, (f: number) => Frame> = {
  shades: f => f < 3 ? { pose: 'idle' } : f < 6 ? { pose: 'idle', props: shades(0) }
    : { pose: 'blink', say: f < 10 ? '' : 'B)', props: shades(1, pick([0, 0, 0, 0, 2, 3, 5, 6], f)) },
  dance: f => {
    const [pose, dx, dy] = pick([
      ['armLeft', -1, 0], ['armLeft', -1, 1], ['idle', 0, 0], ['idle', 0, 1], ['armRight', 1, 0], ['armRight', 1, 1], ['arms', 0, 1], ['arms', 0, 2],
    ] as const, f)
    const isLow = f % 4 < 2 // a note rises beside it
    return { pose, dx, dy, props: [{ row: isLow ? 1 : 0, col: isLow ? 10 : 11, text: pick(['♪', '♫'], f / 4), color: pick([PINK, CYAN, AMBER], f / 4) }] }
  },
  nap: f => ({ pose: 'blink', say: pick(['z', 'zZ', 'zZz'], f / 4) }),
  juggle: f => ({ pose: 'idle', props: juggled(f, [['●', PINK], ['●', AMBER], ['●', CYAN]]) }),
  jump: f => {
    const [pose, dy] = pick([['crouch', 0], ['arms', 1], ['arms', 2], ['arms', 2], ['arms', 1], ['crouch', 0], ['idle', 0], ['idle', 0]] as const, f)
    return { pose, dy, say: dy === 2 ? 'wheee' : '' }
  },
  flower: f => ({ pose: f < 4 ? 'reach' : f < 8 ? 'flower' : 'bloom', say: f < 8 ? '' : 'ta-da' }),
  lift: f => {
    if (f >= 24) return { pose: 'blink', say: 'phew', props: barbell(3) }
    const row = pick([3, 3, 2, 2, 0, 0, 0, 2], f)
    return row ? { pose: 'idle', props: barbell(row) } : { pose: 'arms', dx: f % 2, say: `${Math.floor(f / 8) + 1}!`, props: barbell(0) }
  },
  coffee: f => f % 14 > 7 ? { pose: 'blink', props: [{ row: 2, col: 5, text: '▀▀', color: WHITE, on: CLAY }] } : {
    pose: 'idle', say: f < 14 ? '' : 'ahh',
    props: [{ row: 2, col: 9, text: '█▛', color: WHITE }, { row: 1, col: 9, text: pick(['(', ')'], f / 2), color: DIM }],
  },
  hat: f => Math.floor(f / 4) % 2 ? { pose: 'tip', say: 'fancy' } : { pose: 'hat' },
  look: f => ({ pose: pick(['left', 'left', 'right', 'right', 'idle', 'blink'] as const, f / 2), say: f < 16 ? '' : '?' }),
}

// Clawd's dino friend, facing left toward Clawd, the same 4-row box with headroom on top; STEP is its other stride
const DINO = ['        ', '▀█▄     ', ' ▐████▄▖', '  ▘▘ ▘▘ ']
const STEP = '  ▝▘ ▝▘ '
const MEET = 14 // the dino's column beside Clawd; the spark of the high five sits 2 left of it
const TRIP = 120 // ponytail: a trip every 2 minutes at a fixed time; randomize if it feels too regular
const SPEED = 3 // columns a second

// A sprite's 4 rows moved down y rows (up when y is negative), what leaves the box cut off
export const shift = (rows: string[], y: number) =>
  Array.from({ length: 4 }, (_, i) => rows[i - y] ?? ' '.repeat(rows[0]!.length))

type Dino = { x: number; y: number; step: boolean }
type Look = Frame & { say: string; x: number; dino?: Dino }
// When to draw Clawd (ms; else the samples' own time), whether motion is to be reduced, and the holiday to dress for
export type Show = { at?: number; isStill?: boolean; holiday?: Holiday }

// What Clawd does at a moment (ms): it types while Claude writes, performs an act, rests and blinks, or just blinks while
// it relays what waits on the person. Once a TRIP it crosses the bottom from its spot (x, columns right of it) until
// it leaves the pane's right edge, by canoe or hopping; or, every third trip, the dino visits. No room means no trip.
// `isStill`, for reduced motion, leaves the blinks. Pure, so whoever redraws it animates it.
const last = (xs: number[]) => xs[xs.length - 1] ?? 0

export const clawd = (s: Samples, waiting: boolean, cols: number, { at = s.now, isStill = false, holiday }: Show = {}): Look => {
  const t = Math.floor(at / 1000)
  const frame = Math.floor((at / 1000) * FPS)
  const rest: Look = { pose: t % 15 === 0 ? 'blink' : 'idle', say: '', x: 0 }
  if (waiting) return rest
  if (last(s.tps) > 0) return isStill ? { pose: 'idle', say: '...', x: 0 } : { ...typing(frame), say: '.'.repeat((t % 3) + 1), x: 0 }
  if (isStill) return rest
  const k = (t % TRIP) - TRIP / 2 // seconds into this cycle's trip, which starts halfway through
  const x = k * SPEED
  const mode = Math.floor(t / TRIP) % 3
  if (k >= 0 && mode === 2 && cols >= 24) {
    // The dino walks in from the right edge to Clawd, they jump for a high five, land, and it sinks away
    const n = k - Math.ceil((cols - MEET) / SPEED) // seconds since it reached Clawd
    if (n < 0) return { pose: 'idle', say: '', x: 0, dino: { x: cols - x, y: 0, step: k % 2 === 1 } }
    if (n < 4) return { pose: n ? 'idle' : 'hop', say: '', x: 0, dino: { x: MEET, y: n - 1, step: false } }
  }
  if (k >= 0 && mode < 2 && x < cols - 2) {
    return mode === 0
      ? { pose: k % 2 ? 'stroke' : 'canoe', say: '', x }
      : { pose: k % 2 ? 'hop' : 'idle', say: '', x }
  }
  // ponytail: acts in a fixed order and rhythm; shuffle them if they feel too regular
  const f = frame % (TURN * FPS)
  if (f >= ACT * FPS) return rest
  const act = pick(Object.keys(ACTS), t / TURN)
  return { say: '', x: 0, ...(act === 'hat' && holiday ? PARTY[holiday](f, at) : ACTS[act]!(f)) }
}

const BOX = 12 // columns for Clawd and what it holds
const ROW = 24 // columns that its rows take at least, so that what it says can come and go
const DROP: Partial<Record<Pose, number>> = { crouch: 2, hop: -2 } // how far down a pose has the head, in pixels

// How many rows Clawd takes: one more in a hat, so that it can still jump
const isHat = ({ front, behind }: Costume) => [...front.slice(0, 4), ...behind.slice(0, 4)].some(row => row.some(Boolean))
export const clawdHeight = ({ holiday, at = 0 }: Show = {}) => (holiday && isHat(costumeOf(holiday, at)) ? 5 : 4)

// A block character upside down
const flipped = (ch: string) => {
  const block = BLOCKS.indexOf(ch)
  return block < 0 ? ch : BLOCKS[((block & 3) << 2) | (block >> 2)]!
}

// Clawd in its box, costume and all
const draw = ({ pose, dx: sway = 0, dy = 0, props = [] }: Frame, show: Show) => {
  const costume = show.holiday && costumeOf(show.holiday, show.at ?? 0)
  const isUpsideDown = costume?.isUpsideDown
  const dx = costume ? 0 : sway // half a cell aside, a costume has more colors to a cell than it can hold
  const height = clawdHeight(show)
  const top = height - 4
  const isHatted = pose === 'hat' || pose === 'tip'
  const isAfloat = pose === 'canoe' || pose === 'stroke'
  const pixels: Pixel[][] = Array.from({ length: height * 2 }, () => [])
  // By the pixel of the usual box, its headroom in the first two lines. Upside down, the head is on the ground.
  const put = (x: number, y: number, color: Pixel) => {
    const line = pixels[(isUpsideDown ? 9 - y : y) + top * 2 - dy]
    if (color && x + dx >= 0 && line) line[x + dx] = color
  }
  const wear = (rows: Pixel[][] = []) => {
    for (const [y, row] of rows.entries()) for (const [x, color] of row.entries()) put(x, y - 2 + (DROP[pose] ?? 0), color)
  }
  const symbols: Prop[] = []
  wear(costume?.behind)
  for (const [row, line] of CLAWD[pose].entries()) for (const [col, ch] of [...line].entries()) {
    const block = BLOCKS.indexOf(ch)
    if (block < 0) symbols.push({ row, col, text: ch, color: ch === '✿' ? PINK : WOOD })
    else for (const q of QUARTERS) {
      if ((block >> q) & 1) put(col * 2 + (q & 1), row * 2 + (q >> 1), isAfloat && row === 3 ? WOOD : isHatted && row === 0 ? HAT : CLAY)
    }
  }
  wear(costume?.front)
  const cells = Array.from({ length: height }, (_, r) => Array.from({ length: BOX }, (_, c) => cellOf(QUARTERS.map(q => pixels[r * 2 + (q >> 1)]?.[c * 2 + (q & 1)]))))
  for (const { row, col, text, color, on, isOverhead, isBehind } of [...symbols, ...(props.length ? props : costume?.hold ?? [])]) {
    const r = cells[isOverhead || (isUpsideDown && row < 1) ? 0 : isUpsideDown ? 4 - row : row + top]
    for (const [n, ch] of [...text].entries()) if (r?.[col + n] && !(isBehind && r[col + n]!.ch !== ' ')) r[col + n] = { ch: isUpsideDown ? flipped(ch) : ch, color, on }
  }
  return cells
}

// Clawd's rows as colored runs, `cols` the pane's width; the attention lines (at most two) are what it says.
// A canoe is wood with a wake of water behind it. A visiting dino is drawn from its column on, with the
// high five's spark in front of it.
export const clawdRows = (s: Samples, attn: string[], cols: number, show: Show = {}) => {
  const { say, x, dino, ...frame } = clawd(s, attn.length > 0, cols, show)
  const top = clawdHeight({ at: s.now, ...show }) - 4
  const plain = (text: string, color = CLAY): Cell[] => Array.from(text, ch => ({ ch, color }))
  const said = attn.length ? attn.map(line => `< ${line}`) : [say]
  return draw(frame, { at: s.now, ...show }).map((body, r) => {
    const i = r - top
    // What a trip leaves behind: the flag's stripes at Pride, else the canoe's wake
    const stripes = show.holiday === 'pride' && x > 0 ? RAINBOW[i - 1] : undefined
    const trail = stripes ? Math.min(x, 12) : 0
    const isWake = !stripes && (frame.pose === 'canoe' || frame.pose === 'stroke') && i === 3 && x > 0
    const lead: Cell[] = isWake ? [...plain(' '.repeat(x - 1)), ...plain('~~', BLUE), ...plain(' ')] : plain(' '.repeat(2 + x - trail))
    let cells = [...lead, ...Array.from({ length: trail }, (): Cell => ({ ch: '▀', color: stripes![0], on: stripes![1] })), ...body, ...plain(` ${said[i - 1] ?? ''}`)]
    cells = [...cells, ...plain(' '.repeat(Math.max(0, (dino ? dino.x - 2 : ROW) - cells.length)))]
    if (dino) cells = cells.slice(0, dino.x - 2) // up to the spark's column
    else if (x) cells = cells.slice(0, cols) // gone past the edge, not cut short with a mark
    const runs: { text: string; color: string; on?: string }[] = []
    for (const { ch, color, on } of cells) {
      const run = runs[runs.length - 1]
      if (run && run.color === color && run.on === on) run.text += ch
      else runs.push({ text: ch, color, ...(on ? { on } : {}) })
    }
    if (!dino) return runs
    const d = shift([...DINO.slice(0, 3), dino.step ? STEP : DINO[3]!], dino.y)[i] ?? ' '.repeat(DINO[0]!.length)
    return [...runs, { text: i === 0 && dino.y < 0 ? '✶' : ' ', color: AMBER }, { text: ` ${d}`, color: LEAF }]
  })
}
