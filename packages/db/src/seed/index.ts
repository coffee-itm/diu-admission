import { SECTION_CODES, SECTION_NAMES } from '@diu/domain'
import { and, eq, sql } from 'drizzle-orm'
import { randomBytes } from 'node:crypto'
import type { Db } from '../client'
import { departments, faculties, programs, questionOptions, questions, sections, users } from '../schema'
import { ORG } from './org'
import { seedQuestions } from './questions'

/** Idempotent org + sections seed (safe in every environment). */
export async function seedOrg(db: Db) {
  for (const [i, code] of SECTION_CODES.entries()) {
    await db
      .insert(sections)
      .values({ code, name: SECTION_NAMES[code], sort: i })
      .onConflictDoNothing({ target: sections.code })
  }
  for (const f of ORG) {
    await db.insert(faculties).values({ code: f.code, name: f.name }).onConflictDoNothing({ target: faculties.code })
    const [fac] = await db.select().from(faculties).where(eq(faculties.code, f.code))
    for (const d of f.departments) {
      await db.insert(departments).values({ facultyId: fac!.id, code: d.code, name: d.name }).onConflictDoNothing()
      const [dep] = await db
        .select()
        .from(departments)
        .where(and(eq(departments.facultyId, fac!.id), eq(departments.code, d.code)))
      for (const p of d.programs) {
        await db
          .insert(programs)
          .values({ departmentId: dep!.id, code: p.code, name: p.name })
          .onConflictDoNothing({ target: programs.code })
      }
    }
  }
}

/**
 * Dev/test question bank, authored by a disabled system account that cannot log in.
 * Refuses to run when NODE_ENV=production.
 */
export async function seedDevQuestions(db: Db, perDifficulty = 30) {
  if (process.env.NODE_ENV === 'production') throw new Error('Refusing to load the dev question bank in production')
  const [existing] = await db.select({ n: sql<number>`count(*)::int` }).from(questions)
  if ((existing?.n ?? 0) > 0) return { inserted: 0 }

  const [author] = await db
    .insert(users)
    .values({
      email: 'seed-bot@system.invalid',
      name: 'Seed Bot',
      passwordHash: `!disabled-${randomBytes(16).toString('hex')}`,
      role: 'faculty_member',
      status: 'disabled',
    })
    .onConflictDoUpdate({ target: users.email, set: { status: 'disabled' } })
    .returning()
  const secs = await db.select().from(sections)
  const deps = await db.select().from(departments)
  const byCode = Object.fromEntries(secs.map((s) => [s.code, s.id]))
  const depFor: Record<string, string> = {
    MATH: deps.find((d) => d.code === 'CSE')!.id,
    LOGIC: deps.find((d) => d.code === 'SWE')!.id,
    IT: deps.find((d) => d.code === 'ITM')!.id,
    ENGLISH: deps.find((d) => d.code === 'ENG')!.id,
    BUSINESS: deps.find((d) => d.code === 'BA')!.id,
  }
  let inserted = 0
  for (const q of seedQuestions(perDifficulty)) {
    await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(questions)
        .values({
          sectionId: byCode[q.section]!,
          departmentId: depFor[q.section]!,
          authorId: author!.id,
          status: 'draft',
          stem: q.stem,
          difficulty: q.difficulty,
          explanation: q.explanation,
          tags: ['seed'],
        })
        .returning({ id: questions.id })
      await tx
        .insert(questionOptions)
        .values(
          q.options.map((text, i) => ({ questionId: row!.id, label: 'abcd'[i]!, text, isCorrect: i === q.correct })),
        )
      await tx.update(questions).set({ status: 'approved' }).where(eq(questions.id, row!.id))
    })
    inserted++
  }
  return { inserted }
}
export { seedSyntheticResults } from './synthetic'
