import { describe, expect, it } from 'vitest'
import { parseCpuMax, renderWorkerDefault } from './cpus'

describe('parseCpuMax (cgroup v2 cpu.max)', () => {
  it('rounds quota / period up', () => {
    expect(parseCpuMax('150000 100000\n')).toBe(2)
    expect(parseCpuMax('100000 100000')).toBe(1)
    expect(parseCpuMax('400000 100000')).toBe(4)
    expect(parseCpuMax('50000 100000')).toBe(1)
  })
  it('ignores unlimited and unreadable values', () => {
    expect(parseCpuMax('max 100000')).toBeUndefined()
    expect(parseCpuMax('')).toBeUndefined()
    expect(parseCpuMax('garbage')).toBeUndefined()
    expect(parseCpuMax('100000 0')).toBeUndefined()
  })
})

describe('renderWorkerDefault', () => {
  it('is cpus - 1, capped by the container limit, at least 1', () => {
    expect(renderWorkerDefault(8, undefined)).toBe(7)
    expect(renderWorkerDefault(8, 2)).toBe(1)
    expect(renderWorkerDefault(4, 16)).toBe(3)
    expect(renderWorkerDefault(1, undefined)).toBe(1)
    expect(renderWorkerDefault(8, 1)).toBe(1)
  })
})
