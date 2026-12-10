import { Resvg } from '@resvg/resvg-js'
import { readFileSync, writeFileSync } from 'fs'
import { fileURLToPath } from 'url'
import { dirname, join } from 'path'

const __dirname = dirname(fileURLToPath(import.meta.url))
const publicDir = join(__dirname, '..', 'src', 'public')
const fontsDir = join(__dirname, 'fonts')

// Read SVG
const svgContent = readFileSync(join(publicDir, 'og-image.svg'), 'utf-8')

// Render with resvg — Orbitron (logo wordmark) + M PLUS 2 / M PLUS 1 Code, as static Latin subsets
const resvg = new Resvg(svgContent, {
  font: {
    fontFiles: [
      join(fontsDir, 'Orbitron-Bold.ttf'),
      join(fontsDir, 'MPLUS2-Medium.ttf'),
      join(fontsDir, 'MPLUS2-SemiBold.ttf'),
      join(fontsDir, 'MPLUS1Code-Medium.ttf'),
    ],
    loadSystemFonts: false,
  },
})

const pngData = resvg.render()
const pngBuffer = pngData.asPng()

writeFileSync(join(publicDir, 'og-image.png'), pngBuffer)

console.log('Generated og-image.png')
