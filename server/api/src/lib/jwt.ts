import { jwtVerify, SignJWT } from 'jose'
import type { Role } from '@diu/domain'

const ISS = 'diu-admission-api'
const AUD = 'diu-admission'
export const ACCESS_TTL_SEC = 15 * 60

export interface AccessClaims {
  sub: string
  role: Role
  ev: boolean
  typ: 'access'
}
export interface MfaClaims {
  sub: string
  typ: 'mfa'
  setup: boolean
  client: string
}

export class Jwt {
  private key: Uint8Array
  constructor(secret: string) {
    this.key = new TextEncoder().encode(secret)
  }
  sign(claims: AccessClaims | MfaClaims, ttlSec: number) {
    const { sub, ...rest } = claims
    return new SignJWT(rest)
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(sub)
      .setIssuer(ISS)
      .setAudience(AUD)
      .setIssuedAt()
      .setExpirationTime(`${ttlSec}s`)
      .sign(this.key)
  }
  async verify<T extends AccessClaims | MfaClaims>(token: string, typ: T['typ']): Promise<T | null> {
    try {
      const { payload } = await jwtVerify(token, this.key, { issuer: ISS, audience: AUD, algorithms: ['HS256'] })
      if (payload.typ !== typ || typeof payload.sub !== 'string') return null
      return payload as unknown as T
    } catch {
      return null
    }
  }
}
