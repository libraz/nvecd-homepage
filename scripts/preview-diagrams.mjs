/**
 * Renders every diagram in `theme/diagrams/` into static preview pages so the
 * layout can be checked in a browser in both languages and both themes without
 * running the docs site. Writes one page per diagram plus an index.
 *
 * Usage: node scripts/preview-diagrams.mjs [outDir]
 */
import { readFileSync, readdirSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const dir = join(root, '.vitepress/theme/diagrams')
const outDir = process.argv[2] ?? join(root, '.claude/scratch/diagrams')

mkdirSync(outDir, { recursive: true })

const css = readFileSync(join(root, '.vitepress/theme/styles/components.css'), 'utf8')
  .split('/* ------------------------------------------------------------- Doc diagrams */')[1]
  .split('/* Diagram/figure legend')[0]

// The site loads IBM Plex from Google Fonts; the preview uses the same faces from scripts/fonts.
const fonts = join(root, 'scripts/fonts')
const fontFaces = `
@font-face{font-family:'IBM Plex Sans';src:url('file://${fonts}/IBMPlexSans-VF.ttf');font-weight:100 700}
@font-face{font-family:'IBM Plex Mono';src:url('file://${fonts}/IBMPlexMono-Medium.ttf');font-weight:400 500}
@font-face{font-family:'IBM Plex Mono';src:url('file://${fonts}/IBMPlexMono-SemiBold.ttf');font-weight:600 700}`

const shell = (title, body) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${title}</title>
<style>
${fontFaces}
:root{--vp-c-divider:#e2e8f0;--nv-panel-border:rgba(196,181,253,.14)}
body{margin:0;padding:20px;background:#fff;font:14px system-ui,sans-serif;color:#0f172a}
body.dark{background:#0c0b11;color:#ece9f6}
h2{font:600 12px ui-monospace,monospace;color:#64748b;margin:18px 0 4px}
/* matches the real docs reading column so previews are 1:1 with the site */
.wrap{max-width:844px;margin:0 auto}
a{color:#6d28d9}
${css}
</style></head>
<body><div class="wrap vp-doc">${body}</div></body></html>
`

const names = existsSync(dir)
  ? readdirSync(dir)
      .filter((f) => f.endsWith('.svg'))
      .sort()
  : []

for (const f of names) {
  const svg = readFileSync(join(dir, f), 'utf8')
  const body = ['en', 'ja']
    .map((lang) => `<h2>${f} — ${lang}</h2><figure class="doc-diagram" data-lang="${lang}">${svg}</figure>`)
    .join('\n')
  writeFileSync(join(outDir, `${f.replace(/\.svg$/, '')}.html`), shell(f, body))
  writeFileSync(join(outDir, `${f.replace(/\.svg$/, '')}.dark.html`), shell(f, body).replace('<body>', '<body class="dark">'))
}

writeFileSync(
  join(outDir, 'index.html'),
  shell('diagrams', names.map((f) => `<p><a href="./${f.replace(/\.svg$/, '')}.html">${f}</a></p>`).join('\n'))
)

console.log(`${names.length} diagram(s) -> ${outDir}`)
