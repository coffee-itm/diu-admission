import { GRID, patternBits } from './pattern'

const CELL = 3 // px per pattern cell → one 18 px tile

/**
 * Detector #19: visible tiled watermark (candidate code + session short id) over every question, plus the invisible
 * per-session pixel pattern (pattern.ts) tiled underneath at ~2.5 % opacity for tracing leaked screenshots.
 */
export function Watermark({ text, sessionId }: { text: string; sessionId?: string }) {
  const tiles = Array.from({ length: 24 })
  const bits = sessionId ? patternBits(sessionId) : null
  const patternId = sessionId ? `wm-${sessionId.slice(-8)}` : ''
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute inset-0 select-none overflow-hidden"
      data-testid="watermark"
    >
      {bits ? (
        <svg
          className="absolute inset-0 h-full w-full text-foreground opacity-[0.025]"
          data-testid="watermark-pattern"
          data-bits={bits.join('')}
        >
          <defs>
            <pattern id={patternId} width={GRID * CELL} height={GRID * CELL} patternUnits="userSpaceOnUse">
              {bits.map((b, i) =>
                b ? (
                  <rect
                    key={i}
                    x={(i % GRID) * CELL}
                    y={Math.floor(i / GRID) * CELL}
                    width={CELL}
                    height={CELL}
                    fill="currentColor"
                  />
                ) : null,
              )}
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill={`url(#${patternId})`} />
        </svg>
      ) : null}
      <div className="absolute -inset-1/2 grid rotate-[-24deg] grid-cols-3 gap-x-16 gap-y-20 content-center">
        {tiles.map((_, i) => (
          <span
            key={i}
            className="whitespace-nowrap font-mono text-xs font-semibold tracking-widest"
            style={{ color: 'var(--watermark)' }}
          >
            {text}
          </span>
        ))}
      </div>
    </div>
  )
}
