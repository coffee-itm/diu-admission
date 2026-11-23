import type { ReactNode } from 'react'

/**
 * Stem Markdown subset (F-QB-01): paragraphs/line breaks, **bold**, *italic*, `code`. Rendered to React nodes —
 * never innerHTML (Trusted Types + strict CSP on the exam origin).
 */
export function renderStem(src: string): ReactNode {
  return src.split(/\n{2,}/).map((para, pi) => (
    <p key={pi} className="mb-3 last:mb-0">
      {para.split('\n').map((line, li, arr) => (
        <span key={li}>
          {inline(line)}
          {li < arr.length - 1 ? <br /> : null}
        </span>
      ))}
    </p>
  ))
}

function inline(s: string): ReactNode[] {
  const out: ReactNode[] = []
  const re = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/g
  let last = 0
  let m: RegExpExecArray | null
  let k = 0
  while ((m = re.exec(s))) {
    if (m.index > last) out.push(s.slice(last, m.index))
    const t = m[0]
    if (t.startsWith('**')) out.push(<strong key={k++}>{t.slice(2, -2)}</strong>)
    else if (t.startsWith('`'))
      out.push(
        <code key={k++} className="rounded bg-muted px-1 font-mono text-[0.9em]">
          {t.slice(1, -1)}
        </code>,
      )
    else out.push(<em key={k++}>{t.slice(1, -1)}</em>)
    last = m.index + t.length
  }
  if (last < s.length) out.push(s.slice(last))
  return out
}
