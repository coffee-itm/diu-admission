import { and, asc, candidateProfiles, eq, gt, inArray, programs, results, sessionAnswers, sessions } from '@diu/db'
import type { exams, Tx } from '@diu/db'
import { calculateScore, resolveThresholds, type Thresholds } from '@diu/domain'
import type { Ctx } from './context'
import { answerKey, type PaperEntry } from './sessions'

/**
 * F-RS-04 core: re-scores every result of an exam inside the caller's transaction (which owns the 7461003 lock).
 * Keyset-paged by `results.id`: a page's papers and answers are the only per-result data in memory, so peak heap depends
 * on `pageSize`, not on the exam size (D-28). The answer key is the one structure that grows across pages, and it is
 * bounded by the number of distinct questions.
 */
export async function recomputeExam(
  ctx: Ctx,
  tx: Tx,
  exam: typeof exams.$inferSelect,
  { actorId, reason, pageSize = 1000 }: { actorId: string; reason: string; pageSize?: number },
) {
  const key = new Map<string, string>()
  const overrides = exam.programOverrides as Record<string, Partial<Thresholds>>
  let total = 0
  let changed = 0
  let last: string | null = null
  for (;;) {
    const rows = await tx
      .select({ r: results, paper: sessions.paper, programCode: programs.code })
      .from(results)
      .innerJoin(sessions, eq(sessions.id, results.sessionId))
      .innerJoin(candidateProfiles, eq(candidateProfiles.userId, results.candidateId))
      .innerJoin(programs, eq(programs.id, candidateProfiles.programId))
      .where(last ? and(eq(results.examId, exam.id), gt(results.id, last)) : eq(results.examId, exam.id))
      .orderBy(asc(results.id))
      .limit(pageSize)
    if (rows.length === 0) break
    total += rows.length
    last = rows[rows.length - 1]!.r.id
    const fresh = [...new Set(rows.flatMap((x) => (x.paper as PaperEntry[]).map((q) => q.qid)))].filter(
      (q) => !key.has(q),
    )
    for (const [q, o] of await answerKey(ctx, fresh)) key.set(q, o)
    const answerRows = await tx
      .select({ sid: sessionAnswers.sessionId, qid: sessionAnswers.questionId, opt: sessionAnswers.optionId })
      .from(sessionAnswers)
      .where(
        inArray(
          sessionAnswers.sessionId,
          rows.map((x) => x.r.sessionId),
        ),
      )
    const bySession = new Map<string, Record<string, string | null>>()
    for (const a of answerRows) {
      const m = bySession.get(a.sid) ?? {}
      m[a.qid] = a.opt
      bySession.set(a.sid, m)
    }
    for (const { r, paper, programCode } of rows) {
      const p = paper as PaperEntry[]
      const t = resolveThresholds(
        exam.thresholds as Partial<Thresholds>,
        overrides[programCode],
        overrides[r.programId],
      )
      const s = calculateScore({
        answers: bySession.get(r.sessionId) ?? {},
        questions: p.map((x) => ({
          id: x.qid,
          section: x.section,
          correctOptionId: key.get(x.qid) ?? '',
          optionIds: x.optionOrder,
        })),
        thresholds: t,
        timeTakenSec: r.timeTakenSec,
      })
      if (
        s.percentage !== Number(r.percentage) ||
        s.eligibility !== r.eligibility ||
        s.totalScore !== Number(r.totalScore)
      ) {
        await tx
          .update(results)
          .set({
            sectionScores: s.sectionScores,
            totalScore: s.totalScore,
            percentage: s.percentage,
            eligibility: s.eligibility,
            failedSections: s.failedSections,
            thresholdsUsed: t as unknown as Record<string, number>,
            history: [
              ...r.history,
              {
                at: new Date().toISOString(),
                by: actorId,
                reason,
                percentage: r.percentage,
                eligibility: r.eligibility,
                totalScore: r.totalScore,
                sectionScores: r.sectionScores,
              },
            ],
          })
          .where(eq(results.id, r.id))
        changed++
      }
    }
    if (rows.length < pageSize) break
  }
  return { total, changed }
}
