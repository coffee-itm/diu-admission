import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { Resvg } from '@resvg/resvg-js'
import satori from 'satori'

// render_mode = image (§11.2, R-047): stem + options rendered server-side with the watermark baked in, so the text
// never reaches the DOM or the JSON. PNG output (WebP would need another native dependency).
const require = createRequire(import.meta.url)
let fonts: Array<{ name: string; data: Buffer; weight: 400 | 600; style: 'normal' }> | null = null
function loadFonts() {
  fonts ??= [
    {
      name: 'Inter',
      data: readFileSync(require.resolve('@fontsource/inter/files/inter-latin-400-normal.woff')),
      weight: 400,
      style: 'normal',
    },
    {
      name: 'Inter',
      data: readFileSync(require.resolve('@fontsource/inter/files/inter-latin-600-normal.woff')),
      weight: 600,
      style: 'normal',
    },
  ]
  return fonts
}

type El = { type: string; props: Record<string, unknown> }
const h = (type: string, style: Record<string, unknown>, children?: unknown): El => ({
  type,
  props: { style, children },
})

export async function renderQuestionPng(q: {
  stem: string
  options: Array<{ label: string; text: string }>
  watermark: string
  dark?: boolean
}) {
  const fg = q.dark ? '#e5e7eb' : '#0f172a'
  const bg = q.dark ? '#0f172a' : '#ffffff'
  const border = q.dark ? '#334155' : '#cbd5e1'
  const width = 900
  const tiles = Array.from({ length: 30 }, () =>
    h(
      'div',
      {
        fontSize: 14,
        color: q.dark ? 'rgba(255,255,255,0.07)' : 'rgba(15,23,42,0.07)',
        width: 300,
        height: 90,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        transform: 'rotate(-24deg)',
      },
      q.watermark,
    ),
  )
  const tree = h(
    'div',
    {
      width,
      display: 'flex',
      flexDirection: 'column',
      background: bg,
      color: fg,
      fontFamily: 'Inter',
      padding: 32,
      position: 'relative',
    },
    [
      h(
        'div',
        {
          position: 'absolute',
          top: 0,
          left: 0,
          width,
          height: '100%',
          display: 'flex',
          flexWrap: 'wrap',
          overflow: 'hidden',
        },
        tiles,
      ),
      h('div', { fontSize: 24, lineHeight: 1.5, marginBottom: 24, display: 'flex', whiteSpace: 'pre-wrap' }, q.stem),
      ...q.options.map((o) =>
        h(
          'div',
          {
            display: 'flex',
            alignItems: 'center',
            border: `1px solid ${border}`,
            borderRadius: 10,
            padding: '14px 18px',
            marginBottom: 12,
            fontSize: 20,
          },
          [
            h(
              'div',
              {
                width: 36,
                height: 36,
                borderRadius: 18,
                border: `1px solid ${border}`,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontWeight: 600,
                marginRight: 16,
              },
              o.label,
            ),
            h('div', { display: 'flex', flex: 1 }, o.text),
          ],
        ),
      ),
    ],
  )
  const estHeight = 140 + Math.ceil(q.stem.length / 60) * 36 + q.options.length * 76
  const svg = await satori(tree as unknown as Parameters<typeof satori>[0], {
    width,
    height: estHeight,
    fonts: loadFonts(),
  })
  return new Resvg(svg, { fitTo: { mode: 'width', value: width } }).render().asPng()
}
