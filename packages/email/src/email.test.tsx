import { describe, expect, it } from 'vitest'
import { renderEmail, TEMPLATE_NAMES } from './index'

describe('email templates', () => {
  it.each(TEMPLATE_NAMES)('%s renders', async (name) => {
    const r = await renderEmail(name, {
      name: 'Rahim',
      code: '123456',
      url: 'https://x',
      portalUrl: 'https://p',
      examTitle: 'Fall 2027',
      role: 'dean',
    })
    expect(r.subject.length).toBeGreaterThan(5)
    expect(r.html).toContain('<html')
  })
  it('never contains a score in the result email', async () => {
    const r = await renderEmail('result_available', { name: 'A', examTitle: 'T', portalUrl: 'u', percentage: 99 })
    expect(r.html).not.toContain('99')
  })
})
