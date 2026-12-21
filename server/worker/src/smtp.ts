import nodemailer from 'nodemailer'
import type { Config } from '@diu/api/core'

export function createTransport(config: Config) {
  if (config.EMAIL_DRIVER === 'console') return nodemailer.createTransport({ jsonTransport: true })
  return nodemailer.createTransport({
    host: config.SMTP_HOST,
    port: config.SMTP_PORT,
    secure: config.SMTP_SECURE,
    requireTLS: config.isProd && !config.SMTP_SECURE,
    auth: config.SMTP_USER ? { user: config.SMTP_USER, pass: config.SMTP_PASS ?? '' } : undefined,
    pool: true,
    maxConnections: 3,
  })
}
