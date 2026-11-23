/** Returns an integer in [0, max). Inject `crypto.randomInt` on the server. */
export type RandomInt = (max: number) => number

export const mathRandomInt: RandomInt = (max) => Math.floor(Math.random() * max)

/** Fisher–Yates shuffle. Returns a new array; the input is not mutated. */
export function shuffle<T>(arr: readonly T[], randomInt: RandomInt = mathRandomInt): T[] {
  const result = [...arr]
  for (let i = result.length - 1; i > 0; i--) {
    const j = randomInt(i + 1)
    const tmp = result[i] as T
    result[i] = result[j] as T
    result[j] = tmp
  }
  return result
}

/** Adapter for float RNGs in [0, 1) (used by deterministic tests). */
export const fromFloatRng =
  (rng: () => number): RandomInt =>
  (max) =>
    Math.floor(rng() * max)
