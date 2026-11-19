import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Breadcrumbs, Stepper } from './navigation'

const steps = [
  { id: 'a', label: 'Account' },
  { id: 'b', label: 'Academics' },
  { id: 'c', label: 'Program' },
]
const count = (html: string, needle: string) => html.split(needle).length - 1

describe('Stepper', () => {
  it('marks exactly one step as current', () => {
    for (const current of [0, 1, 2]) {
      const html = renderToStaticMarkup(<Stepper steps={steps} current={current} />)
      expect(count(html, 'aria-current="step"'), `current=${current}`).toBe(1)
    }
  })
  it('marks the step at the current index, and earlier steps as done', () => {
    const html = renderToStaticMarkup(<Stepper steps={steps} current={1} />)
    expect(html).toMatch(/<li[^>]*data-state="done"[^>]*>.*Account/)
    expect(html).toMatch(/<li[^>]*aria-current="step"[^>]*data-state="current"[^>]*>.*Academics/)
    expect(html).toMatch(/<li[^>]*data-state="todo"[^>]*>.*Program/)
  })
  it('has no current step once every step is done', () => {
    const html = renderToStaticMarkup(<Stepper steps={steps} current={steps.length} />)
    expect(count(html, 'aria-current')).toBe(0)
    expect(count(html, 'data-state="done"')).toBe(3)
  })
  it('is a labelled ordered list', () => {
    const html = renderToStaticMarkup(<Stepper steps={steps} current={0} label="Sign-up progress" />)
    expect(html).toContain('<ol')
    expect(html).toContain('aria-label="Sign-up progress"')
  })
})

describe('Breadcrumbs', () => {
  const items = [{ label: 'Exams', href: '/exams' }, { label: 'Spring 2026', href: '/exams/1' }, { label: 'Edit' }]
  it('renders every item but the last as a link', () => {
    const html = renderToStaticMarkup(<Breadcrumbs items={items} />)
    expect(count(html, '<a ')).toBe(2)
    expect(html).toContain('href="/exams"')
    expect(html).toContain('href="/exams/1"')
  })
  it('last item is not a link and is the current page', () => {
    const html = renderToStaticMarkup(<Breadcrumbs items={items} />)
    expect(html).toMatch(/<span[^>]*aria-current="page"[^>]*>Edit<\/span>/)
    expect(html).not.toMatch(/<a [^>]*>Edit/)
  })
  it('keeps the last item unlinked even when it has an href', () => {
    const html = renderToStaticMarkup(
      <Breadcrumbs
        items={[
          { label: 'Home', href: '/' },
          { label: 'Here', href: '/here' },
        ]}
      />,
    )
    expect(html).not.toContain('href="/here"')
  })
  it('lets the app supply the link element (router Link)', () => {
    const html = renderToStaticMarkup(
      <Breadcrumbs
        items={items}
        renderLink={(item, className) => (
          <span data-router-link={item.href} className={className}>
            {item.label}
          </span>
        )}
      />,
    )
    expect(count(html, 'data-router-link')).toBe(2)
    expect(count(html, '<a ')).toBe(0)
  })
  it('is a labelled navigation landmark', () => {
    expect(renderToStaticMarkup(<Breadcrumbs items={items} />)).toContain('<nav aria-label="Breadcrumb"')
  })
})
