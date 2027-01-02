// Builds the docs page: README.md as _site/index.html, with screenshots in docs/img that the pane's own
// render hook draws from the sample data in scenes.mjs.
//   npm ci --prefix docs && npm run build --prefix docs
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { build } from 'esbuild'
import { Marked } from 'marked'

import { scenes } from './scenes.mjs'

const at = path => fileURLToPath(new URL(path, import.meta.url))
const esc = text => text.replace(/[&<>"]/g, ch => `&#${ch.charCodeAt(0)};`)

// --- The pane: the real hooks module, on a stand-in for the engine that only hands over the sample data

const engine = `
export const atom = (ref, initial) => ({ ref, initial })
export const read = async ($, atom) => (atom.ref.key === 'samples' ? $.sample : atom.initial)
export const update = () => { throw new Error('the docs build only draws') }
globalThis.h = (type, props, ...children) => ({ type, props: props ?? {}, children: children.flat(Infinity) })
`
const bundle = at('node_modules/.cache/register.mjs')
await build({
  stdin: { contents: "export * from './hooks/register'; export { clawdRows } from './hooks/clawd'; export { HOLIDAYS } from './hooks/holidays'", resolveDir: at('..') }, outfile: bundle,
  bundle: true, format: 'esm', jsx: 'transform', jsxFactory: 'h', tsconfigRaw: {},
  plugins: [{
    name: 'engine',
    setup(b) {
      b.onResolve({ filter: /^claude-code$/ }, () => ({ path: 'claude-code', namespace: 'engine' }))
      b.onLoad({ filter: /.*/, namespace: 'engine' }, () => ({ contents: engine }))
    },
  }],
})
const { register, clawdRows, HOLIDAYS } = await import(pathToFileURL(bundle))
let render
register((event, ...rest) => {
  if (event === 'ui.render') render = rest.at(-1)
  return { catch() {} }
})

// A drawn tree as rows of { text, color, bold, dim } runs, each row cut to the pane's width as the terminal cuts it
const rowsOf = (node, cols) => {
  if (!node) return []
  if (node.type === 'Box') {
    if (node.props.flexDirection !== 'column') throw new Error('only column boxes are drawn')
    return node.children.flatMap(child => rowsOf(child, cols))
  }
  const runs = []
  const walk = (child, style) => {
    if (typeof child === 'string') runs.push({ ...style, text: child })
    else if (child) {
      const { color = style.color, bold = style.bold, dimColor: dim = style.dim, backgroundColor: on = style.on } = child.props
      for (const c of child.children) walk(c, { color, bold, dim, on })
    }
  }
  walk(node, {})
  const cells = runs.flatMap(({ text, ...style }) => [...text].map(ch => ({ ch, ...style })))
  if (cells.length <= cols) return [cells]
  return [node.props.wrap === 'truncate-start'
    ? [{ ...cells[0], ch: '…' }, ...cells.slice(1 - cols)]
    : [...cells.slice(0, cols - 1), { ...cells[cols - 1], ch: '…' }]]
}

// --- The screenshot: an SVG where every symbol is a shape, so it looks the same with any font

const W = 9 // a cell's width; its height is twice that, as in most terminals
const H = 18
const num = n => String(Math.round(n * 100) / 100)
const rect = (x, y, w, h) => `M${num(x)} ${num(y)}h${num(w)}v${num(h)}h${num(-w)}z`
const disc = (x, y, r) => `M${num(x - r)} ${num(y)}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z`

const QUADS = { '▘': 1, '▝': 2, '▀': 3, '▖': 4, '▌': 5, '▞': 6, '▛': 7, '▗': 8, '▚': 9, '▐': 10, '▜': 11, '▄': 12, '▙': 13, '▟': 14, '█': 15 }
const SHADES = { '░': 0.22, '▒': 0.5, '▓': 0.8 }
const SHAPES = {
  '●': (x, y) => disc(x + 4.5, y + 9, 3.6),
  '○': (x, y) => disc(x + 4.5, y + 9, 3.6) + disc(x + 4.5, y + 9, 2.4),
  '◐': (x, y) => `${disc(x + 4.5, y + 9, 3.6)}M${num(x + 4.5)} ${num(y + 6.6)}a2.4 2.4 0 0 1 0 4.8z`,
  '▸': (x, y) => `M${num(x + 2)} ${num(y + 5.5)}l5.5 3.5l-5.5 3.5z`,
  '▼': (x, y) => `M${num(x + 0.8)} ${num(y + 5)}h7.4l-3.7 7.5z`,
  '✗': (x, y) => `M${num(x + 1.2)} ${num(y + 6.4)}l1.3-1.3l2 2.4l2-2.4l1.3 1.3l-2.2 2.6l2.2 2.6l-1.3 1.3l-2-2.4l-2 2.4l-1.3-1.3l2.2-2.6z`,
  '✿': (x, y) => [[0, -2.7], [2.6, -0.8], [1.6, 2.2], [-1.6, 2.2], [-2.6, -0.8]].map(([dx, dy]) => disc(x + 4.5 + dx, y + 9 + dy, 1.7)).join(''),
  '✶': (x, y) => `M${num(x + 4.5)} ${num(y + 4)}l1.2 3.6l3.3 1.4l-3.3 1.4l-1.2 3.6l-1.2-3.6l-3.3-1.4l3.3-1.4z`,
  '♪': (x, y) => `${disc(x + 3.2, y + 12.6, 2)}${rect(x + 4.4, y + 4.5, 1, 8)}${rect(x + 5.4, y + 4.5, 2, 2)}`,
  '♫': (x, y) => `${disc(x + 2, y + 12.6, 1.8)}${disc(x + 6.4, y + 12.6, 1.8)}${rect(x + 3, y + 4.5, 0.9, 8)}${rect(x + 7.4, y + 4.5, 0.9, 8)}${rect(x + 3.9, y + 4.5, 3.5, 2)}`,
}
const TEXT = /^[\x20-\x7e·…]$/ // what any monospaced font has

// A cell as path data, or undefined where it is text
const shape = (ch, x, y) => {
  const code = ch.codePointAt(0)
  if (code >= 0x2800 && code <= 0x28ff) {
    // Dots 1-3 and 7 run down the left column, 4-6 and 8 down the right
    return [[0, 0], [0, 1], [0, 2], [1, 0], [1, 1], [1, 2], [0, 3], [1, 3]]
      .filter((_, bit) => (code >> bit) & 1)
      .map(([dx, dy]) => rect(x + 1.25 + dx * 4.5, y + 1.25 + dy * 4.5, 2, 2)).join('')
  }
  if (QUADS[ch]) {
    return [0, 1, 2, 3].filter(bit => (QUADS[ch] >> bit) & 1)
      .map(bit => rect(x + (bit % 2) * (W / 2), y + (bit >> 1) * (H / 2), W / 2, H / 2)).join('')
  }
  const eighths = ' ▁▂▃▄▅▆▇'.indexOf(ch)
  if (eighths > 0) return rect(x, y + H - (eighths * H) / 8, W, (eighths * H) / 8)
  if (SHADES[ch]) return rect(x, y + 3, W, H - 6)
  return SHAPES[ch]?.(x, y)
}

const screenshot = (rows, cols, title = '>_ SYSMON :: localhost') => {
  const pad = 16
  const top = 40
  const width = cols * W + pad * 2
  const height = rows.length * H + top + pad
  const grounds = [] // cells with a color behind them
  const paths = new Map() // fill attributes: path data
  const texts = []
  rows.forEach((cells, r) => {
    const y = top + r * H
    let run
    cells.forEach(({ ch, color, bold, dim, on }, c) => {
      const x = pad + c * W
      if (on) grounds.push(`<path fill="${on}" d="${rect(x, y, W, H)}"/>`)
      const d = shape(ch, x, y)
      if (d === undefined && !TEXT.test(ch)) throw new Error(`no shape for ${ch} (U+${ch.codePointAt(0).toString(16)})`)
      if (d !== undefined || ch === ' ') {
        run = undefined
        if (d) {
          const key = `fill="${color}"${SHADES[ch] ? ` opacity="${SHADES[ch]}"` : ''}`
          paths.set(key, (paths.get(key) ?? '') + d)
        }
        return
      }
      const style = `fill="${color}"${bold ? ' font-weight="700"' : ''}${dim ? ' opacity="0.6"' : ''}`
      if (run?.style !== style) texts.push(run = { style, y: y + 13.5, xs: [], text: '' })
      run.xs.push(x)
      run.text += ch
    })
  })
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" font-family="ui-monospace,SFMono-Regular,Menlo,Consolas,'DejaVu Sans Mono',monospace" font-size="15">
<rect x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" rx="8" fill="#101010" stroke="#3a3a3a"/>
<text x="${pad}" y="25" fill="#8a8a8a">${esc(title)}</text>
${grounds.map(g => `${g}\n`).join('')}${[...paths].map(([fill, d]) => `<path ${fill} fill-rule="evenodd" d="${d}"/>`).join('\n')}
${texts.map(t => `<text ${t.style} y="${num(t.y)}" x="${t.xs.join(' ')}">${esc(t.text)}</text>`).join('\n')}
</svg>
`
}

rmSync(at('img'), { recursive: true, force: true })
mkdirSync(at('img'))
for (const [name, { cols, rows, sample }] of Object.entries(scenes)) {
  const $ = { sample, ui: { resolve: () => ({ Box: 'Box', Text: 'Text' }) } }
  const tree = await render($, { surface: 'terminal', props: { bodyColumns: cols, scroll: { bodyRows: rows ?? 0 } } })
  const drawn = rowsOf(tree, cols)
  if (rows && drawn.length > rows) throw new Error(`${name} draws ${drawn.length} rows in a pane of ${rows}`)
  writeFileSync(at(`img/${name}.svg`), screenshot(drawn, cols))
}

// Clawd in every costume, 6 to a row, as it stands at rest
const ACROSS = 6
const WIDE = 16
const costumes = []
for (let i = 0; i < HOLIDAYS.length; i += ACROSS) {
  const block = HOLIDAYS.slice(i, i + ACROSS).map(holiday => {
    const drawn = clawdRows(scenes.pane.sample, [], 0, { at: scenes.pane.sample.now, isStill: true, holiday })
      .map(runs => runs.flatMap(({ text, ...style }) => [...text].map(ch => ({ ch, ...style }))).slice(0, WIDE))
    const blank = [...' '.repeat(WIDE)].map(ch => ({ ch, color: '#8a8a8a' }))
    return [...Array(5 - drawn.length).fill(blank), ...drawn, [...`  ${holiday}`.padEnd(WIDE)].map(ch => ({ ch, color: '#8a8a8a' })), blank]
  })
  for (let r = 0; r < 7; r++) costumes.push(block.flatMap(rows => rows[r]))
}
writeFileSync(at('img/costumes.svg'), screenshot(costumes, ACROSS * WIDE, '/sysmon <name>'))

// --- The page: README.md in a small template

const readme = readFileSync(at('../README.md'), 'utf8')
const { repository, version, description } = JSON.parse(readFileSync(at('../.claude-plugin/plugin.json'), 'utf8'))

const shown = [...readme.matchAll(/\]\(docs\/img\/([\w-]+)\.svg\)/g)].map(m => m[1])
const drawings = [...Object.keys(scenes), 'costumes']
const odd = [...shown.filter(name => !drawings.includes(name)), ...drawings.filter(name => !shown.includes(name))]
if (odd.length) throw new Error(`README.md and scenes.mjs disagree about: ${odd.join(', ')}`)

const sections = []
const marked = new Marked({
  renderer: {
    heading({ tokens, depth, text }) {
      const id = text.toLowerCase().replace(/[^\w]+/g, '-')
      if (depth === 2) sections.push({ id, text })
      return `<h${depth} id="${id}">${this.parser.parseInline(tokens)}</h${depth}>\n`
    },
    image: ({ href, text }) => `<img src="${esc(href.replace(/^docs\//, ''))}" alt="${esc(text)}">`,
    table(token) {
      const row = (cells, tag) => `<tr>${cells.map(c => `<${tag}>${this.parser.parseInline(c.tokens)}</${tag}>`).join('')}</tr>`
      return `<div class="wide"><table><thead>${row(token.header, 'th')}</thead><tbody>${token.rows.map(r => row(r, 'td')).join('')}</tbody></table></div>\n`
    },
  },
})
const body = marked.parse(readme)
const page = readFileSync(at('page.html'), 'utf8')
  .replaceAll('{{description}}', () => esc(description))
  .replaceAll('{{repository}}', () => esc(repository))
  .replaceAll('{{version}}', () => esc(version))
  .replace('{{nav}}', () => sections.map(s => `<a href="#${s.id}">${esc(s.text)}</a>`).join('\n      '))
  .replace('{{body}}', () => body)

const site = at('../_site')
rmSync(site, { recursive: true, force: true })
mkdirSync(site)
writeFileSync(`${site}/index.html`, page)
cpSync(at('img'), `${site}/img`, { recursive: true })
console.log(`_site/index.html and ${drawings.length} screenshots`)
