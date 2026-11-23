import { notifications, type DbOrTx } from '@diu/db'
import type { Ctx } from './context'

export type EmailTemplate = 'otp_verify' | 'otp_reset' | 'invite' | 'result_available' | 'disqualified' | 'smtp_test'

export interface EmailJob {
  notificationId: string
  to: string
  template: EmailTemplate
  data: Record<string, unknown>
}

/** Records a notification row and queues the send (worker: retries ×5, exponential backoff, rate limited). */
export async function enqueueEmail(
  ctx: Ctx,
  db: DbOrTx,
  input: {
    to: string
    userId?: string | null
    template: EmailTemplate
    data: Record<string, unknown>
    examId?: string | null
  },
) {
  const [n] = await db
    .insert(notifications)
    .values({ toEmail: input.to, userId: input.userId ?? null, template: input.template, examId: input.examId ?? null })
    .returning({ id: notifications.id })
  const job: EmailJob = { notificationId: n!.id, to: input.to, template: input.template, data: input.data }
  await ctx.queues.email.add(input.template, job, {
    attempts: 5,
    backoff: { type: 'exponential', delay: 5_000 },
    removeOnComplete: 1000,
    removeOnFail: 5000,
  })
  return n!.id
}
