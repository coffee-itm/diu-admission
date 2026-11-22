// Generates the PWA / Apple touch icons from the committed DIU crest. Run once after changing the crest:
//   pnpm --filter @diu/candidate pwa:icons
// The generated PNGs are committed, so CI and Vercel do not need the rasteriser.
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { Resvg } from '@resvg/resvg-js'

const root = resolve(import.meta.dirname, '..')
const source = readFileSync(join(root, 'public/brand/crest-128.png')).toString('base64')
const out = join(root, 'public/brand')

const icon = (size, crestSize) => {
  const offset = (size - crestSize) / 2
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
  <rect width="${size}" height="${size}" fill="#ffffff"/>
  <image href="data:image/png;base64,${source}" x="${offset}" y="${offset}" width="${crestSize}" height="${crestSize}"/>
</svg>`
}

const render = (name, size, crestSize) => {
  const png = new Resvg(icon(size, crestSize), { fitTo: { mode: 'width', value: size } }).render().asPng()
  writeFileSync(join(out, name), png)
  console.log(`wrote ${name} (${size}x${size}, crest ${crestSize}px)`)
}

render('icon-180.png', 180, 150)
render('icon-192.png', 192, 160)
render('icon-512.png', 512, 430)
// Maskable icons are cropped to a circle/squircle: keep the crest inside the 80% safe zone.
render('icon-maskable-512.png', 512, 320)
