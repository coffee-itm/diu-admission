import { readFileSync } from 'node:fs'
import { availableParallelism } from 'node:os'

/** CPUs granted by a cgroup v2 `cpu.max` ("<quota> <period>" or "max <period>"): ceil(quota / period); undefined if unlimited or unparseable. */
export function parseCpuMax(text: string): number | undefined {
  const [quota, period] = text.trim().split(/\s+/)
  const q = Number(quota)
  const p = Number(period)
  if (quota === 'max' || !Number.isFinite(q) || !Number.isFinite(p) || q <= 0 || p <= 0) return undefined
  return Math.ceil(q / p)
}

const cgroupCpus = () => {
  try {
    return parseCpuMax(readFileSync('/sys/fs/cgroup/cpu.max', 'utf8'))
  } catch {
    return undefined
  }
}

/** Default render worker count: one fewer than the CPUs we may actually use (host cores capped by the container's CPU limit), at least 1. */
export const renderWorkerDefault = (host = availableParallelism(), limit = cgroupCpus()) =>
  Math.max(1, Math.min(host, limit ?? host) - 1)
