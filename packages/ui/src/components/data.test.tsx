import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { clampPercent, Progress, ResponsiveTable } from './data'

describe('clampPercent', () => {
  it('clamps to 0-100 and treats non-finite values as 0', () => {
    expect(clampPercent(-5)).toBe(0)
    expect(clampPercent(0)).toBe(0)
    expect(clampPercent(42.5)).toBe(42.5)
    expect(clampPercent(100)).toBe(100)
    expect(clampPercent(250)).toBe(100)
    expect(clampPercent(Number.NaN)).toBe(0)
    expect(clampPercent(Number.POSITIVE_INFINITY)).toBe(0)
  })
})

describe('Progress', () => {
  it('exposes a progressbar with its value', () => {
    const html = renderToStaticMarkup(<Progress value={40} label="Profile completion" />)
    expect(html).toContain('role="progressbar"')
    expect(html).toContain('aria-valuenow="40"')
    expect(html).toContain('aria-valuemin="0"')
    expect(html).toContain('aria-valuemax="100"')
    expect(html).toContain('aria-label="Profile completion"')
    expect(html).toContain('width:40%')
  })
  it('clamps out-of-range values', () => {
    expect(renderToStaticMarkup(<Progress value={180} label="x" />)).toContain('aria-valuenow="100"')
    expect(renderToStaticMarkup(<Progress value={-3} label="x" />)).toContain('aria-valuenow="0"')
    expect(renderToStaticMarkup(<Progress value={-3} label="x" />)).toContain('width:0%')
  })
  it('does not animate for reduced-motion users', () => {
    expect(renderToStaticMarkup(<Progress value={10} label="x" />)).toContain('motion-reduce:transition-none')
  })
})

describe('ResponsiveTable', () => {
  type Row = { id: string; name: string; score: number }
  const rows: Row[] = [
    { id: '1', name: 'Rahima', score: 91 },
    { id: '2', name: 'Karim', score: 78 },
  ]
  const columns = [
    { key: 'name', header: 'Candidate', cell: (r: Row) => r.name },
    { key: 'score', header: 'Score', cell: (r: Row) => r.score },
  ]
  const render = () =>
    renderToStaticMarkup(<ResponsiveTable caption="Results" columns={columns} rows={rows} rowKey={(r) => r.id} />)
  it('renders a table from sm up with a sticky first column', () => {
    const html = render()
    expect(html).toContain('<table')
    expect(html).toContain('<caption')
    expect((html.match(/<th[ >]/g) ?? []).length).toBe(2)
    expect(html).toMatch(/<th[^>]*class="[^"]*sticky left-0/)
    expect(html).toMatch(/<td[^>]*class="[^"]*sticky left-0/)
  })
  it('renders a card list under sm, labelled by column header', () => {
    const html = render()
    expect(html).toContain('sm:hidden')
    expect((html.match(/<li[ >]/g) ?? []).length).toBe(2)
    expect(html).toContain('<dt')
    expect(html).toContain('Score')
  })
  it('shows the empty message instead of an empty table', () => {
    const html = renderToStaticMarkup(
      <ResponsiveTable columns={columns} rows={[]} rowKey={(r: Row) => r.id} empty="No results yet" />,
    )
    expect(html).toContain('No results yet')
    expect(html).not.toContain('<table')
  })
  it('puts rowProps on the table row only and lets a card cell drop test ids', () => {
    const html = renderToStaticMarkup(
      <ResponsiveTable
        columns={[
          {
            key: 'name',
            header: 'Candidate',
            cell: (r: Row) => <a data-testid="open">{r.name}</a>,
            cardCell: (r: Row) => <a>{r.name}</a>,
          },
          { key: 'score', header: 'Score', cell: (r: Row) => r.score },
        ]}
        rows={rows}
        rowKey={(r) => r.id}
        rowProps={() => ({ 'data-testid': 'row' })}
      />,
    )
    expect((html.match(/data-testid="row"/g) ?? []).length).toBe(2)
    expect((html.match(/data-testid="open"/g) ?? []).length).toBe(2)
    expect((html.match(/Rahima/g) ?? []).length).toBe(2)
  })
  it('lets long unbreakable card content wrap instead of widening the page', () => {
    const html = renderToStaticMarkup(
      <ResponsiveTable
        columns={[
          { key: 'name', header: 'Candidate', cell: (r: Row) => r.name },
          { key: 'note', header: 'Reason', cell: () => 'x'.repeat(200) },
        ]}
        rows={rows}
        rowKey={(r) => r.id}
      />,
    )
    expect(html).toMatch(/<ul[^>]*class="[^"]*grid-cols-1/)
    expect(html).toMatch(/<li[^>]*class="[^"]*min-w-0/)
    expect(html).toMatch(/<dl[^>]*class="[^"]*grid-cols-1/)
    expect(html).toMatch(/<dd[^>]*class="[^"]*break-words/)
  })
})
