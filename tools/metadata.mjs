// Checks what `claude plugin validate` does not: that the plugin and marketplace manifests, the changelog
// and the README agree with each other.
//   node tools/metadata.mjs                  check
//   node tools/metadata.mjs --minimum        print the oldest Claude Code version the plugin allows
//   node tools/metadata.mjs --notes <tag>    check, and that the tag names this version; print its changelog
import { existsSync, readFileSync } from 'node:fs'

const text = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
const plugin = JSON.parse(text('.claude-plugin/plugin.json'))
const market = JSON.parse(text('.claude-plugin/marketplace.json'))
const changelog = text('CHANGELOG.md')

const problems = []
const check = (isFine, problem) => {
  if (!isFine) problems.push(problem)
}

const minimum = /^>=(\d+\.\d+\.\d+)$/.exec(plugin.engines?.['claude-code'])?.[1]
check(minimum, 'plugin.json: engines["claude-code"] must read ">=X.Y.Z", so that CI can test that version')
check(!minimum || text('README.md').includes(`Claude Code ${minimum} or later`), `README.md: must say "Claude Code ${minimum} or later", as plugin.json does`)

check(/^\d+\.\d+\.\d+$/.test(plugin.version), `plugin.json: version "${plugin.version}" is not X.Y.Z`)
for (const key of ['displayName', 'description', 'license']) check(plugin[key], `plugin.json: ${key} is missing`)
for (const key of ['homepage', 'repository']) check(/^https:\/\//.test(plugin[key]), `plugin.json: ${key} must be an https URL`)

// People install the plugin by its marketplace entry's name, and an entry's version or engines would
// compete with plugin.json's
const entries = market.plugins.filter(entry => entry.name === plugin.name)
check(entries.length === 1, `marketplace.json: must list "${plugin.name}" once, under the name plugin.json gives it`)
for (const key of ['version', 'engines']) check(entries.every(entry => !(key in entry)), `marketplace.json: leave ${key} to plugin.json`)

// Claude Code would install its packages on every user's machine
check(!existsSync(new URL('../package.json', import.meta.url)), 'package.json: keep it out of the plugin root; dev tools belong in tools/')

// The changelog's sections, newest first: "## 1.2.3 - 2026-01-31"
const sections = changelog.split(/^## /m).slice(1).map(section => {
  const [heading, ...body] = section.split('\n')
  const [, version, date] = /^(\d+\.\d+\.\d+) - (\d{4}-\d{2}-\d{2})$/.exec(heading) ?? []
  return { heading, version, date, body: body.join('\n').trim() }
}).filter(({ heading }) => heading !== 'Unreleased')
for (const { heading, version, body } of sections) check(version && body, `CHANGELOG.md: "## ${heading}" must read "## X.Y.Z - YYYY-MM-DD" and have text under it`)
check(sections[0]?.version === plugin.version, `CHANGELOG.md: the newest version is ${sections[0]?.version}, but plugin.json says ${plugin.version}`)

const [mode, tag] = process.argv.slice(2)
if (mode === '--notes') check(tag === `${plugin.name}--v${plugin.version}`, `the tag is "${tag}", but plugin.json makes it ${plugin.name}--v${plugin.version}`)

if (problems.length) {
  for (const problem of problems) console.error(process.env.GITHUB_ACTIONS ? `::error::${problem}` : `✘ ${problem}`)
  process.exit(1)
}
console.log(mode === '--minimum' ? minimum : mode === '--notes' ? sections[0].body : `✔ ${plugin.name} ${plugin.version}: manifests, changelog and README agree`)
