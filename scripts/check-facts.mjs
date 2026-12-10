// Verifies the facts this site restates from the nvecd repository, so a stale
// one fails the build instead of shipping.
//
//   1. The advertised version. `latestVersion` in .vitepress/config.ts drives
//      the nav, the hero and the JSON-LD. The site documents the released
//      version, so it is compared with the latest release tag reachable in the
//      core repo, and every core file below is read at that tag: its
//      NVECDCLIENT_VERSION_STRING in src/client/export.h and CMakeLists.txt
//      fallback must name the tag's version. A working tree already preparing
//      the next release does not move the expectation. Without a tag the
//      working tree is read instead; without the core repo beside this one
//      (the site builds alone on Cloudflare) the comparison is skipped with a
//      note rather than guessed at.
//   2. Pinned versions in examples: image tags, release download URLs and
//      package file names that a reader copies as-is. With the core repo
//      checked out, every package file name must also be an asset its release
//      workflow publishes.
//   3. The quick-start session the landing page, the hero panel and the
//      behaviour animation replay. Every command and score in
//      src/data/quickstart-session.json must appear in the core README, and
//      each replay scenario (the session with its ids swapped) in each locale's
//      recorded transcript under src/data/replay-transcripts/.
//   4. Benchmark figures written as prose. A measured value with a unit on a
//      benchmark page must exist in the active snapshot, within the rounding
//      its decimals allow.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)))
const srcDir = path.join(root, 'src')
// NVECD_CORE points the check at another checkout; scripts/check-facts-control.mjs uses it.
const CORE = path.resolve(root, process.env.NVECD_CORE ?? '../nvecd')
const coreHere = fs.existsSync(path.join(CORE, 'src/client/export.h'))
const problems = []
const notes = []

const read = (file) => fs.readFileSync(file, 'utf-8')

const git = (...args) => {
  try {
    return execFileSync('git', ['-C', CORE, ...args], { encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] })
  } catch {
    return null
  }
}

// The latest release tag reachable from the core repo's HEAD; core files are read as of it.
const releaseTag = coreHere ? git('describe', '--tags', '--abbrev=0')?.trim() || null : null

/** A core repo file as of the release tag, or from the working tree when there is no tag; null if absent. */
const coreFile = (rel) => {
  if (releaseTag) return git('show', `${releaseTag}:${rel}`)
  const abs = path.join(CORE, rel)
  return fs.existsSync(abs) ? read(abs) : null
}
const coreAt = releaseTag ? `../nvecd at ${releaseTag}` : '../nvecd (working tree)'

function markdownFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'public' || entry.name === 'data') continue
    const abs = path.join(dir, entry.name)
    if (entry.isDirectory()) markdownFiles(abs, out)
    else if (entry.name.endsWith('.md')) out.push(abs)
  }
  return out
}

const pages = markdownFiles(srcDir).map((file) => ({ rel: path.relative(root, file), lines: read(file).split('\n') }))

// --- 1. Advertised version vs. the core sources ------------------------------

const siteVersion = read(path.join(root, '.vitepress/config.ts')).match(/^const latestVersion = '([^']+)'/m)?.[1]
if (!siteVersion) problems.push('Could not read `latestVersion` from .vitepress/config.ts.')

const versionIn = (header) => header?.match(/#define NVECDCLIENT_VERSION_STRING "([^"]+)"/)?.[1]

if (siteVersion && coreHere) {
  const coreVersion = versionIn(coreFile('src/client/export.h'))
  const cmakeVersion = coreFile('CMakeLists.txt')?.match(/set\(PROJECT_VERSION_FROM_GIT "([^"]+)"\)/)?.[1]
  const tagVersion = releaseTag?.replace(/^v/, '')
  const expected = tagVersion ?? coreVersion
  if (!coreVersion) {
    problems.push(`NVECDCLIENT_VERSION_STRING not found in src/client/export.h of ${coreAt}.`)
  } else if (tagVersion && coreVersion !== tagVersion) {
    problems.push(`The release tag ${releaseTag} carries ${coreVersion} in src/client/export.h, not ${tagVersion}.`)
  }
  if (expected && expected !== siteVersion) {
    problems.push(`.vitepress/config.ts advertises v${siteVersion} but the latest release is ${expected} (${coreAt}). Update latestVersion.`)
  }
  if (coreVersion && cmakeVersion && cmakeVersion !== coreVersion) {
    problems.push(
      `The core repo disagrees with itself at ${coreAt}: export.h says ${coreVersion}, the CMakeLists.txt ` +
        `fallback says ${cmakeVersion}.`
    )
  }
  // Control: a working tree preparing the next release must not move the expectation off the tag.
  const workingVersion = versionIn(read(path.join(CORE, 'src/client/export.h')))
  if (releaseTag && workingVersion && workingVersion !== tagVersion) {
    notes.push(`../nvecd working tree carries ${workingVersion}, ahead of ${releaseTag}; checked against ${releaseTag}.`)
  }
} else if (siteVersion) {
  notes.push('Core repo not checked out beside this one: version and README comparisons skipped.')
}

// --- 2. Pinned versions in examples ------------------------------------------

// `ghcr.io/libraz/nvecd:0.9.0`, `nvecd-0.9.0-1.el9.x86_64.rpm`, `nvecd_0.9.0-1.noble_amd64.deb`,
// and the `version: 0.9.0` line of an INFO reply.
const VERSION_PATTERNS = [
  /\/nvecd:(\d+\.\d+\.\d+)/g,
  /\bnvecd-(\d+\.\d+\.\d+)-\d/g,
  /\bnvecd_(\d+\.\d+\.\d+)-\d/g,
  /^version: (\d+\.\d+\.\d+)$/g,
  /\/nvecd\/releases\/download\/v(\d+\.\d+\.\d+)\//g
]

if (siteVersion) {
  for (const { rel, lines } of pages) {
    lines.forEach((line, i) => {
      for (const pattern of VERSION_PATTERNS) {
        for (const m of line.matchAll(pattern)) {
          if (m[1] !== siteVersion) problems.push(`${rel}:${i + 1} shows version ${m[1]}; the site advertises v${siteVersion}.`)
        }
      }
    })
  }
}

// Package file names must be assets the release workflow publishes: its build matrices and the
// install lines of its release notes give every name.
const wf = coreHere ? coreFile('.github/workflows/release.yml') : null
if (siteVersion && wf) {
  const listAfter = (anchor, key) => {
    const from = wf.indexOf(anchor)
    const m = from < 0 ? null : wf.slice(from).match(new RegExp(`^\\s+${key}: \\[([^\\]]+)\\]`, 'm'))
    return m ? m[1].split(',').map((s) => s.trim().replace(/^'|'$/g, '')) : []
  }
  const els = listAfter('matrix:\n        el:', 'el')
  const rpmArchs = listAfter('matrix:\n        el:', 'arch')
  const codenames = listAfter('matrix:\n        codename:', 'codename')
  const debArchs = listAfter('matrix:\n        codename:', 'arch')
  const RPM_LINE = 'nvecd-${VERSION}-1.el\\$(rpm -E %rhel).\\$(uname -m).rpm'
  const DEB_LINE = 'nvecd_${VERSION}-1.\\$(. /etc/os-release && echo "\\$VERSION_CODENAME")_\\$(dpkg --print-architecture).deb'
  if (![els, rpmArchs, codenames, debArchs].every((l) => l.length) || !wf.includes(RPM_LINE) || !wf.includes(DEB_LINE)) {
    problems.push(`.github/workflows/release.yml of ${coreAt} no longer names its packages the way this check reads them; update the asset-name check.`)
  } else {
    const assets = new Set(['SHA256SUMS'])
    for (const el of els) for (const arch of rpmArchs) assets.add(`nvecd-${siteVersion}-1.el${el}.${arch}.rpm`)
    for (const cn of codenames) for (const arch of debArchs) assets.add(`nvecd_${siteVersion}-1.${cn}_${arch}.deb`)
    const FILE = /\bnvecd[-_]\d+\.\d+\.\d+-[^\s/'"`)<]*?\.(?:rpm|deb)\b/g
    const URL = /\/nvecd\/releases\/download\/v[^/\s]+\/([^\s'"`)<]+)/g
    for (const { rel, lines } of pages) {
      lines.forEach((line, i) => {
        const names = [...line.matchAll(FILE)].map((m) => m[0]).concat([...line.matchAll(URL)].map((m) => m[1]))
        for (const name of new Set(names)) {
          if (!assets.has(name)) problems.push(`${rel}:${i + 1} names "${name}", which the v${siteVersion} release does not publish.`)
        }
      })
    }
  }
}

// --- 3. Quick-start session vs. the core README ------------------------------

const session = JSON.parse(read(path.join(srcDir, 'data/quickstart-session.json')))
if (coreHere) {
  const readme = coreFile('README.md') ?? ''
  // The README aligns arguments with extra spaces (`EVENT bob   ADD widget 100`).
  const flat = readme.replace(/[ \t]+/g, ' ')
  const expected = [
    ...session.events.map((e) => `EVENT ${e.ctx} ADD ${e.item} ${e.score}`),
    ...session.vectors.map((v) => `VECSET ${v.item} ${v.values}`),
    `SIM ${session.queryItem} ${session.topK} mode=events`,
    ...session.eventsRanking.map((r, i) => `${i + 1}) ${r.item} (score: ${r.score})`),
    `SIM ${session.queryItem} ${session.topK} mode=fusion`,
    ...session.fusionRanking.map((r, i) => `${i + 1}) ${r.item} (score: ${r.score})`)
  ]
  for (const text of expected) {
    if (!flat.includes(text)) problems.push(`src/data/quickstart-session.json: "${text}" is not in README.md of ${coreAt}.`)
  }
  // The README prints the events answer before the fusion one; a swapped pair would still match above.
  const eventsAt = flat.indexOf(`mode=events\n# (${session.eventsRanking.length} results)`)
  const fusionAt = flat.indexOf(`mode=fusion\n# (${session.fusionRanking.length} results)`)
  if (eventsAt < 0 || fusionAt < 0) {
    problems.push('src/data/quickstart-session.json: the README no longer prints both SIM answers with their result counts.')
  }
}

// The animation labels each co-occurrence edge with s_i * s_j (docs/en/events-and-co-occurrence.md),
// so each events-mode score must be that product for the pair of the query item and the neighbour.
for (const row of session.eventsRanking) {
  const product = session.events
    .filter((e) => e.item === row.item)
    .map((e) => {
      const seed = session.events.find((s) => s.ctx === e.ctx && s.item === session.queryItem)
      return seed ? seed.score * e.score : 0
    })
    .reduce((a, b) => a + b, 0)
  if (product.toFixed(4) !== row.score) {
    problems.push(`src/data/quickstart-session.json: ${row.item} scores ${row.score} but its events multiply to ${product}.`)
  }
}

// Each replay scenario is the README session with its ids swapped (and, per locale, its context
// ids from localeContexts); each locale's recorded transcript must show every command and
// answer line of the swapped session, in the session's order.
for (const [name, scenario] of Object.entries(session.scenarios ?? {})) for (const [locale, transcript] of Object.entries(scenario.transcripts)) {
  const contexts = session.localeContexts?.[locale] ?? {}
  const id = (x) => contexts[x] ?? scenario.ids[x] ?? x
  const answer = (rows) => [`(${rows.length} results)`, ...rows.map((r, i) => `${i + 1}) ${id(r.item)} (score: ${r.score})`)]
  const expected = [
    ...session.events.map((e) => `$ nvecd-cli -p 11017 EVENT ${id(e.ctx)} ADD ${id(e.item)} ${e.score}`),
    `$ nvecd-cli -p 11017 SIM ${id(session.queryItem)} ${session.topK} mode=events`,
    ...answer(session.eventsRanking),
    ...session.vectors.map((v) => `$ nvecd-cli -p 11017 VECSET ${id(v.item)} ${v.values}`),
    `$ nvecd-cli -p 11017 SIM ${id(session.queryItem)} ${session.topK} mode=fusion`,
    ...answer(session.fusionRanking)
  ]
  const file = path.join(srcDir, 'data', transcript)
  const lines = fs.existsSync(file) ? read(file).split('\n') : []
  let at = 0
  for (const text of expected) {
    const found = lines.indexOf(text, at)
    if (found < 0) {
      problems.push(`src/data/quickstart-session.json: scenario "${name}" (${locale}) expects "${text}" in ${transcript}, in order.`)
      break
    }
    at = found + 1
  }
}

// --- 4. Benchmark prose vs. the active snapshot ------------------------------

const benchModule = path.join(srcDir, 'data/benchmark.ts')
const BENCH_PAGES = ['src/benchmarks.md', 'src/ja/benchmarks.md']

if (fs.existsSync(benchModule)) {
  const active = read(benchModule).match(/from '\.\/(benchmark-[^']+\.json)'/)?.[1]
  const snapshotFile = active && path.join(srcDir, 'data', active)
  if (!snapshotFile || !fs.existsSync(snapshotFile)) {
    problems.push('Could not resolve the active snapshot import in src/data/benchmark.ts.')
  } else {
    const snapshot = JSON.parse(read(snapshotFile))
    // Every numeric leaf, converted to a base unit by its key suffix.
    const SCALE = { Us: ['s', 1e-6], Ms: ['s', 1e-3], MiB: ['B', 2 ** 20], GiB: ['B', 2 ** 30], Bytes: ['B', 1] }
    const measured = { s: [], B: [] }
    const collect = (value, key = '') => {
      if (Array.isArray(value)) value.forEach((v) => collect(v, key))
      else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) collect(v, k)
      else if (typeof value === 'number') {
        const suffix = Object.keys(SCALE).find((s) => key.endsWith(s))
        if (suffix) measured[SCALE[suffix][0]].push(value * SCALE[suffix][1])
      }
    }
    collect(snapshot)

    // "12.3 ms", "850 µs", "1.5 GiB"; the decimals written set the tolerance.
    const UNIT = { 'µs': ['s', 1e-6], us: ['s', 1e-6], ms: ['s', 1e-3], s: ['s', 1], MiB: ['B', 2 ** 20], GiB: ['B', 2 ** 30], MB: ['B', 1e6], GB: ['B', 1e9] }
    const FIGURE = /(?<![\w.])(\d[\d,]*(?:\.(\d+))?)\s?(µs|us|ms|s|MiB|GiB|MB|GB)\b/g
    for (const rel of BENCH_PAGES) {
      const page = pages.find((p) => p.rel === rel)
      if (!page) continue
      let inCode = false
      page.lines.forEach((line, i) => {
        if (/^\s*(```|~~~)/.test(line)) inCode = !inCode
        if (inCode) return
        for (const m of line.matchAll(FIGURE)) {
          const [dim, scale] = UNIT[m[3]]
          const value = Number(m[1].replace(/,/g, '')) * scale
          const tolerance = 0.5 * 10 ** -(m[2]?.length ?? 0) * scale + 1e-12
          if (!measured[dim].some((v) => Math.abs(v - value) <= tolerance)) {
            problems.push(`${rel}:${i + 1} states "${m[0]}", which no value in ${active} matches.`)
          }
        }
      })
    }
  }
} else if (BENCH_PAGES.some((rel) => pages.some((p) => p.rel === rel))) {
  problems.push('A benchmark page exists but src/data/benchmark.ts does not.')
}

// --- report ------------------------------------------------------------------

for (const note of notes) console.log(`note: ${note}`)

if (problems.length) {
  console.error(`\nFact check failed (${problems.length} problem(s)):\n`)
  for (const p of problems) console.error(`  ${p}`)
  console.error('')
  process.exit(1)
}

console.log(
  `Fact check passed: site advertises v${siteVersion}; pinned versions match; ` +
    'the quick-start session matches the core README; benchmark prose matches the snapshot.'
)
