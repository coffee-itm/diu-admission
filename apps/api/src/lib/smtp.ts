import nodemailer from 'nodemailer'
import type { Config } from '../config'

export function createTransport(config: Config) {
  if (config.EMAIL_DRIVER === 'console') return nodemailer.createTransport({ jsonTransport: true })
  return nodemailer.createTransport({
    host: config.SMTP_HOST,
    port: config.SMTP_PORT,
    secure: config.SMTP_SECURE,
    auth: config.SMTP_USER ? { user: config.SMTP_USER, pass: config.SMTP_PASS ?? '' } : undefined,
    pool: true,
    maxConnections: 3,
  })
}

export async function smtpWorks(config: Config): Promise<{ ok: boolean; detail: string }> {
  if (config.EMAIL_DRIVER === 'console') return { ok: true, detail: 'console driver (emails are logged, not sent)' }
  const t = createTransport(config)
  try {
    await t.verify()
    return { ok: true, detail: `${config.SMTP_HOST}:${config.SMTP_PORT} reachable` }
  } catch (e) {
    return { ok: false, detail: (e as Error).message }
  } finally {
    t.close()
  }
}
