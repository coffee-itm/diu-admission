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

  // R-065: the hero photo and the crest are in the HTML, with intrinsic sizes (no layout shift, LCP preloadable).
  it('contains the hero photo and the sized crest', () => {
    const html = render()
    expect(html).toContain('/brand/students-768.webp')
    expect(/<img[^>]*src="\/brand\/crest-64\.png"[^>]*>/.exec(html)?.[0]).toMatch(
      /width="\d+"[^>]*height="\d+"|height="\d+"[^>]*width="\d+"/,
    )
    expect(/<img[^>]*students-768\.webp[^>]*>/.exec(html)?.[0]).toMatch(/fetchpriority="high"/i)
  })
})
