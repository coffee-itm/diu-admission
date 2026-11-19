// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { render } from './prerender'

describe('prerender', () => {
  it('renders the landing page without window/document', () => {
    expect(typeof window).toBe('undefined')
    const html = render()
    const h1 = /<h1[^>]*>([\s\S]*?)<\/h1>/.exec(html)?.[1]?.replace(/<[^>]+>/g, '')
    expect(h1).toBe('One admission test for every DIU program.')
    expect(html).toContain('data-testid="cta-signup"')
    expect(html).not.toContain('<script')
  })
})
