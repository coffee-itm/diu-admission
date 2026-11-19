import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from 'node:crypto'

/** AES-256-GCM. Output: base64url(iv ‖ tag ‖ ciphertext). (§13.5) */
export function encrypt(key: Buffer, plaintext: string | Buffer): string {
  const iv = randomBytes(12)
  const c = createCipheriv('aes-256-gcm', key, iv)
  const enc = Buffer.concat([c.update(plaintext), c.final()])
  return Buffer.concat([iv, c.getAuthTag(), enc]).toString('base64url')
}

export function decrypt(key: Buffer, token: string): Buffer {
  const raw = Buffer.from(token, 'base64url')
  const d = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12))
  d.setAuthTag(raw.subarray(12, 28))
  return Buffer.concat([d.update(raw.subarray(28)), d.final()])
}

export const sha256 = (s: string | Buffer) => createHash('sha256').update(s).digest('hex')
export const hmacB64url = (key: Buffer | string, data: string) =>
  createHmac('sha256', key).update(data).digest('base64url')
export const hmacHex = (key: Buffer | string, data: string) => createHmac('sha256', key).update(data).digest('hex')
export const randomToken = (bytes = 32) => randomBytes(bytes).toString('base64url')
export const otp6 = () => randomInt(0, 1_000_000).toString().padStart(6, '0')

export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a)
  const bb = Buffer.from(b)
  if (ab.length !== bb.length) {
    timingSafeEqual(ab, ab)
    return false
  }
  return timingSafeEqual(ab, bb)
}
