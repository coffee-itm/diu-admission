/** Collapses concurrent loads of the same key into one promise (cold-cache thundering herd at exam start). */
const inflight = new Map<string, Promise<unknown>>()
export function singleFlight<T>(key: string, load: () => Promise<T>): Promise<T> {
  const hit = inflight.get(key)
  if (hit) return hit as Promise<T>
  const p = load().finally(() => inflight.delete(key))
  inflight.set(key, p)
  return p
}
