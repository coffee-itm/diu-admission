import argon2 from 'argon2'
import { zxcvbn, zxcvbnOptions } from '@zxcvbn-ts/core'
import * as common from '@zxcvbn-ts/language-common'
import * as en from '@zxcvbn-ts/language-en'

zxcvbnOptions.setOptions({
  dictionary: { ...common.dictionary, ...en.dictionary },
  graphs: common.adjacencyGraphs,
  translations: en.translations,
})

let memoryCost = 65_536
export function configurePasswordHashing(memoryKiB: number) {
  memoryCost = memoryKiB
}

/** argon2id, m=64 MiB, t=3, p=1 (§13.2). */
export const hashPassword = (pw: string) =>
  argon2.hash(pw, { type: argon2.argon2id, memoryCost, timeCost: 3, parallelism: 1 })

let dummyHash: string | null = null
/** Verifies, and burns the same time when the user doesn't exist (no enumeration by timing). */
export async function verifyPassword(hash: string | null | undefined, pw: string): Promise<boolean> {
  if (!hash || !hash.startsWith('$argon2')) {
    dummyHash ??= await hashPassword('dummy-password-for-timing')
    await argon2.verify(dummyHash, pw).catch(() => false)
    return false
  }
  return argon2.verify(hash, pw).catch(() => false)
}

export function passwordStrength(pw: string, userInputs: string[] = []) {
  const r = zxcvbn(pw, userInputs)
  return { score: r.score, warning: r.feedback.warning ?? '', suggestions: r.feedback.suggestions }
}
