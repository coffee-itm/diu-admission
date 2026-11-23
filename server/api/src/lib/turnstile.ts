import type { Ctx } from '../core/context'
import { AppError } from './errors'

const TIMEOUT_MS = 5000

/** Cloudflare Turnstile siteverify. Fails closed: a missing token, `success:false`, a network error or a timeout all reject. */
export async function verifyTurnstile(ctx: Ctx, token: string | undefined, ip: string): Promise<boolean> {
  if (!token) return false
  try {
    const res = await fetch(ctx.config.TURNSTILE_VERIFY_URL, {
      method: 'POST',
      body: new URLSearchParams({ secret: ctx.config.TURNSTILE_SECRET ?? '', response: token, remoteip: ip }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (!res.ok) return false
    return ((await res.json()) as { success?: unknown }).success === true
  } catch {
    return false
  }
}

/** No-op when TURNSTILE_SECRET is unset; otherwise throws 403 CAPTCHA_FAILED unless the token verifies. */
export async function requireTurnstile(ctx: Ctx, token: string | undefined, ip: string) {
  if (!ctx.config.TURNSTILE_SECRET) return
  if (!(await verifyTurnstile(ctx, token, ip)))
    throw new AppError('FORBIDDEN', 'Please complete the security check', { reason: 'CAPTCHA_FAILED' })
}
