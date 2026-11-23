import { describe, expect, it } from 'vitest'
import { ipAllowed, validCidr } from './ipallow'

describe('LAB IP allowlist', () => {
  it('matches CIDRs, handles IPv4-mapped IPv6, empty list allows all', () => {
    expect(ipAllowed('10.20.3.4', ['10.20.0.0/16'])).toBe(true)
    expect(ipAllowed('::ffff:10.20.3.4', ['10.20.0.0/16'])).toBe(true)
    expect(ipAllowed('10.21.3.4', ['10.20.0.0/16'])).toBe(false)
    expect(ipAllowed('192.168.1.10', ['192.168.1.10'])).toBe(true)
    expect(ipAllowed('2001:db8::5', ['2001:db8::/32'])).toBe(true)
    expect(ipAllowed('1.2.3.4', [])).toBe(true)
    expect(ipAllowed('garbage', ['10.0.0.0/8'])).toBe(false)
  })
  it('validates CIDR strings', () => {
    expect(validCidr('10.0.0.0/8')).toBe(true)
    expect(validCidr('10.0.0.0/33')).toBe(false)
    expect(validCidr('nope/8')).toBe(false)
  })
})
