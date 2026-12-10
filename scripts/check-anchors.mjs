// Fails the build when a link's #fragment matches no id on its target page.
//
// VitePress checks that linked pages exist but not their fragments. Heading ids
// are derived from the heading text, so a renamed heading, an added {#id}, or a
// Japanese link written with a precomposed voiced kana (the generated id keeps
// the NFKD-decomposed form) breaks a link silently. This runs on the built HTML,
// so it sees the ids VitePress actually generated.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)))
const dist = path.join(root, '.vitepress/dist')

if (!fs.existsSync(dist)) {
  console.error('check-anchors: .vitepress/dist not found; run vitepress build first.')
  process.exit(1)
}

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(abs, out)
    else if (entry.name.endsWith('.html')) out.push(abs)
  }
  return out
}

const decodeEntities = (s) =>
  s
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')

const decodeFragment = (s) => {
  try {
    return decodeURIComponent(s)
  } catch {
    return s
  }
}

const pages = walk(dist)
const html = new Map(pages.map((file) => [file, fs.readFileSync(file, 'utf-8')]))
const ids = new Map(
  [...html].map(([file, text]) => [
    file,
    new Set([...text.matchAll(/\sid="([^"]*)"/g)].map((m) => decodeEntities(m[1])))
  ])
)

// "/docs/x", "/docs/x.html" and "/docs/" all name a file in dist.
function resolveTarget(fromFile, href) {
  if (href === '') return fromFile
  const base = href.startsWith('/') ? path.join(dist, href) : path.resolve(path.dirname(fromFile), href)
  for (const candidate of [base, `${base}.html`, path.join(base, 'index.html')]) {
    if (ids.has(candidate)) return candidate
  }
  return null
}

const problems = []
for (const [file, text] of html) {
  for (const m of text.matchAll(/\shref="([^"]*)"/g)) {
    const href = decodeEntities(m[1])
    const hash = href.indexOf('#')
    if (hash < 0 || /^[a-z][a-z0-9+.-]*:/i.test(href)) continue
    const fragment = decodeFragment(href.slice(hash + 1))
    if (fragment === '') continue
    const target = resolveTarget(file, href.slice(0, hash))
    // A missing page is reported by VitePress's own dead-link check.
    if (target && !ids.get(target).has(fragment)) {
      problems.push(`${path.relative(dist, file)} links to ${href}, but that page has no id "${fragment}".`)
    }
  }
}

if (problems.length) {
  const unique = [...new Set(problems)]
  console.error(`\nAnchor check failed (${unique.length} problem(s)):\n`)
  for (const p of unique) console.error(`  ${p}`)
  console.error('')
  process.exit(1)
}

console.log(`Anchor check passed: ${pages.length} pages, every #fragment resolves.`)
