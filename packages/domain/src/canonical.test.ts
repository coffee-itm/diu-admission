import { describe, expect, it } from 'vitest'
import { canonicalJson } from './canonical'

describe('canonicalJson', () => {
  it('sorts keys deeply and drops undefined', () => {
    expect(canonicalJson({ b: 1, a: { d: [1, { z: 1, y: null }], c: undefined }, t: new Date(0) })).toBe(
      '{"a":{"d":[1,{"y":null,"z":1}]},"b":1,"t":"1970-01-01T00:00:00.000Z"}',
    )
    expect(canonicalJson(undefined)).toBe('null')
    expect(canonicalJson('x')).toBe('"x"')
  })
})
