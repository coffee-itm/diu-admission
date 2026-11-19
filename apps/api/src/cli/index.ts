import { createInterface } from 'node:readline/promises'
import { stdin, stdout } from 'node:process'
import { eq, staffScopes, users } from '@diu/db'
import { loadConfig } from '../config'
import { createContext, createOfflineContext } from '../core/context'
import { writeAudit } from '../core/audit'
import { verifyAuditWithAnchors } from '../core/anchors'
import { hashPassword, passwordStrength } from '../lib/password'

// pnpm --filter @diu/api cli <command> [--flags]   (F-AUTH-09: no default credentials anywhere)
const [cmd, ...rest] = process.argv.slice(2)
const flags = Object.fromEntries(
  rest.flatMap((a, i) =>
    a.startsWith('--') ? [[a.slice(2), rest[i + 1]?.startsWith('--') ? 'true' : (rest[i + 1] ?? 'true')]] : [],
  ),
) as Record<string, string>

async function ask(q: string, hidden = false) {
  const rl = createInterface({ input: stdin, output: stdout, terminal: true })
  if (hidden) {
    const out = rl as unknown as { _writeToOutput: (s: string) => void }
    const orig = out._writeToOutput.bind(rl)
    out._writeToOutput = (s: string) => (s.includes(q) ? orig(s) : orig('*'))
  }
  const a = await rl.question(q)
  rl.close()
  if (hidden) stdout.write('\n')
  return a.trim()
}

// `openapi` only needs the route tree: dummy secrets, nothing is contacted.
const specEnv = {
  NODE_ENV: 'test',
  APP_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
  JWT_SECRET: 'openapi-jwt-secret-that-is-long-enough-1234',
  COOKIE_SECRET: 'openapi-cookie-secret',
  DATABASE_URL: 'postgres://openapi:openapi@127.0.0.1:1/openapi',
  VALKEY_URL: 'redis://127.0.0.1:1',
  EMAIL_DRIVER: 'console',
  LOG_LEVEL: 'silent',
  ARGON2_MEMORY_KIB: '4096',
} as NodeJS.ProcessEnv
const config = loadConfig(cmd === 'openapi' ? specEnv : process.env)
const ctx = cmd === 'openapi' ? createOfflineContext(config) : createContext(config, 'cli')
try {
  switch (cmd) {
    case 'create-admin': {
      const email = (flags.email ?? (await ask('Admin email: '))).toLowerCase()
      const name = flags.name ?? (await ask('Full name: '))
      const password = flags.password ?? process.env.ADMIN_PASSWORD ?? (await ask('Password (≥ 12 chars): ', true))
      if (password.length < 12 || passwordStrength(password, [email, name]).score < 3)
        throw new Error('Password too weak (min 12 chars, zxcvbn ≥ 3)')
      const [exists] = await ctx.db.select({ id: users.id }).from(users).where(eq(users.email, email))
      if (exists) throw new Error('A user with that email already exists')
      await ctx.db.transaction(async (tx) => {
        const [u] = await tx
          .insert(users)
          .values({
            email,
            name,
            passwordHash: await hashPassword(password),
            role: 'admin',
            emailVerifiedAt: new Date(),
          })
          .returning()
        await tx.insert(staffScopes).values({ userId: u!.id, scopeType: 'university' })
        await writeAudit(tx, {
          actorId: null,
          action: 'cli.create_admin',
          entity: 'user',
          entityId: u!.id,
          diff: { email },
        })
      })
      console.log(`Admin ${email} created. Sign in to the console; you will be asked to set up 2FA.`)
      break
    }
    case 'audit-verify': {
      const r = await verifyAuditWithAnchors(ctx)
      console.log(
        r.ok
          ? `Audit chain OK (${r.checked} rows, ${r.anchors} anchors)`
          : `Audit chain BROKEN: ${r.brokenAt ? `row ${r.brokenAt}` : ''} ${JSON.stringify(r.mismatches)}`,
      )
      process.exitCode = r.ok ? 0 : 2
      break
    }
    case 'migrate': {
      const { runMigrations } = await import('@diu/db/migrate')
      for (const url of [config.DATABASE_DIRECT_URL ?? config.DATABASE_URL, process.env.REPLICA_DATABASE_URL].filter(
        Boolean,
      ) as string[]) {
        await runMigrations(url)
        console.log(`migrated ${new URL(url).host}`)
      }
      break
    }
    case 'load-prepare': {
      // Dev/staging only: N verified candidates registered for a fresh open exam + access tokens for k6.
      if (config.isProd && flags.force !== 'true') throw new Error('Refusing in production')
      const n = Number(flags.n ?? 500)
      const { v7 } = await import('uuid')
      const { candidateProfiles, examSlots, exams, programs, registrations } = await import('@diu/db')
      const [prog] = await ctx.db.select().from(programs).limit(1)
      const [creator] = await ctx.db.select().from(users).where(eq(users.role, 'admin')).limit(1)
      if (!creator) throw new Error('Create an admin first')
      const now = Date.now()
      const [exam] = await ctx.db
        .insert(exams)
        .values({
          title: `Load test ${new Date().toISOString()}`,
          status: 'live',
          regStartAt: new Date(now - 3600_000),
          regEndAt: new Date(now + 3600_000),
          durationMin: 60,
          sections: [
            { sectionCode: 'MATH', count: 6, difficultyMix: { easy: 2, medium: 2, hard: 2 } },
            { sectionCode: 'LOGIC', count: 6, difficultyMix: { easy: 2, medium: 2, hard: 2 } },
          ],
          releaseAt: new Date(now + 7200_000),
          createdBy: creator.id,
          violationPolicy: { onLimit: 'flag' },
        })
        .returning()
      const [slot] = await ctx.db
        .insert(examSlots)
        .values({
          examId: exam!.id,
          startAt: new Date(now - 60_000),
          endAt: new Date(now + 5400_000),
          capacity: n + 10,
        })
        .returning()
      const pw = await hashPassword(`load-${Math.random()}`)
      const out: Array<{ token: string; examId: string }> = []
      for (let i = 0; i < n; i += 500) {
        const batch = Array.from({ length: Math.min(500, n - i) }, (_, k) => ({
          id: v7(),
          email: `load.${exam!.id.slice(-6)}.${i + k}@load.test`,
        }))
        await ctx.db.insert(users).values(
          batch.map((b) => ({
            id: b.id,
            email: b.email,
            name: 'Load Candidate',
            passwordHash: pw,
            role: 'candidate' as const,
            emailVerifiedAt: new Date(),
          })),
        )
        await ctx.db.insert(candidateProfiles).values(
          batch.map((b) => ({
            userId: b.id,
            fullName: 'Load Candidate',
            phone: '+8801700000000',
            programId: prog!.id,
            sscGpa: 5,
            hscGpa: 5,
            hscGroup: 'science',
          })),
        )
        await ctx.db
          .insert(registrations)
          .values(batch.map((b) => ({ examId: exam!.id, slotId: slot!.id, candidateId: b.id })))
        for (const b of batch)
          out.push({
            token: await ctx.jwt.sign({ sub: b.id, role: 'candidate', ev: true, typ: 'access' }, 2 * 3600),
            examId: exam!.id,
          })
      }
      const file = flags.out ?? 'load/tokens.json'
      const { writeFileSync } = await import('node:fs')
      writeFileSync(file, JSON.stringify(out))
      console.log(`exam ${exam!.id}: ${n} candidates → ${file}`)
      break
    }
    case 'analytics-bench': {
      // Dev only (R-033 done-when): seed N finished candidates, refresh the views, then p95 of every analytics endpoint
      // for an admin and a department head (in-process, through the real routes + auth).
      if (config.isProd) throw new Error('Refusing in production')
      const n = Number(flags.n ?? 30000)
      const runs = Number(flags.runs ?? 40)
      const { seedSyntheticResults } = await import('@diu/db/seed')
      const { departments, examSlots, exams, programs, questions } = await import('@diu/db')
      const { refreshAnalytics } = await import('../core/analytics')
      const { buildApp } = await import('../app')
      const [creator] = await ctx.db.select().from(users).where(eq(users.role, 'admin')).limit(1)
      if (!creator) throw new Error('Create an admin first')
      const progs = await ctx.db.select({ id: programs.id }).from(programs)
      const qs = await ctx.db
        .select({ id: questions.id })
        .from(questions)
        .where(eq(questions.status, 'approved'))
        .limit(12)
      const now = Date.now()
      const [exam] = await ctx.db
        .insert(exams)
        .values({
          title: `Analytics bench ${new Date().toISOString()}`,
          status: 'closed',
          regStartAt: new Date(now - 86400_000),
          regEndAt: new Date(now - 7200_000),
          durationMin: 60,
          sections: [{ sectionCode: 'MATH', count: 6, difficultyMix: { easy: 2, medium: 2, hard: 2 } }],
          createdBy: creator.id,
        })
        .returning()
      const [slot] = await ctx.db
        .insert(examSlots)
        .values({
          examId: exam!.id,
          startAt: new Date(now - 4 * 3600_000),
          endAt: new Date(now - 3600_000),
          capacity: n + 10,
        })
        .returning()
      let t = performance.now()
      await seedSyntheticResults(ctx.db, {
        examId: exam!.id,
        slotId: slot!.id,
        n,
        programIds: progs.map((p) => p.id),
        questionIds: qs.map((q) => q.id),
      })
      console.log(`seeded ${n} results + ${n * qs.length} answers in ${Math.round(performance.now() - t)} ms`)
      t = performance.now()
      const r = await refreshAnalytics(ctx, { force: true })
      console.log(`refresh_analytics(): ${r?.ms} ms`)
      const [dept] = await ctx.db.select().from(departments).limit(1)
      const [head] = await ctx.db
        .insert(users)
        .values({
          email: `bench.head.${now}@load.test`,
          name: 'Bench Head',
          passwordHash: 'x',
          role: 'dept_head',
          emailVerifiedAt: new Date(),
        })
        .returning()
      await ctx.db.insert(staffScopes).values({ userId: head!.id, scopeType: 'department', departmentId: dept!.id })
      const app = await buildApp(ctx, { logger: false })
      const tokens = {
        admin: await ctx.jwt.sign({ sub: creator.id, role: 'admin', ev: true, typ: 'access' }, 3600),
        dept_head: await ctx.jwt.sign({ sub: head!.id, role: 'dept_head', ev: true, typ: 'access' }, 3600),
      }
      const rows: Array<{ endpoint: string; as: string; p50: number; p95: number; max: number }> = []
      for (const ep of ['summary', 'sections', 'distribution', 'programs', 'timeline', 'integrity', 'items']) {
        for (const [as, token] of Object.entries(tokens)) {
          const ms: number[] = []
          for (let i = 0; i < runs; i++) {
            const s = performance.now()
            const res = await app.inject({
              method: 'GET',
              url: `/v1/analytics/${ep}?exam=${exam!.id}`,
              headers: { authorization: `Bearer ${token}`, origin: config.APP_ORIGIN_CONSOLE },
            })
            if (res.statusCode !== 200) throw new Error(`${ep} → ${res.statusCode} ${res.body.slice(0, 200)}`)
            ms.push(performance.now() - s)
          }
          ms.sort((a, b) => a - b)
          const q = (p: number) => Math.round(ms[Math.min(ms.length - 1, Math.floor(p * ms.length))]! * 10) / 10
          rows.push({ endpoint: ep, as, p50: q(0.5), p95: q(0.95), max: q(1) })
        }
      }
      console.table(rows)
      await app.close()
      console.log(`exam ${exam!.id}; worst p95 ${Math.max(...rows.map((x) => x.p95))} ms`)
      break
    }
    case 'recompute-bench': {
      // Dev only (D-28): seed N finished candidates with a realistic paper and answers, then run the paged recompute in one
      // transaction while sampling RSS / heap every 100 ms. Peak should depend on --page, not on --n.
      if (config.isProd) throw new Error('Refusing in production')
      const n = Number(flags.n ?? 30000)
      const pageSize = Number(flags.page ?? 1000)
      const qCount = Number(flags.q ?? 60)
      const { seedSyntheticResults } = await import('@diu/db/seed')
      const { examSlots, exams, inArray, programs, questionOptions, questions, sessions } = await import('@diu/db')
      const { recomputeExam } = await import('../core/recompute')
      const [creator] = await ctx.db.select().from(users).where(eq(users.role, 'admin')).limit(1)
      if (!creator) throw new Error('Create an admin first')
      const progs = await ctx.db.select({ id: programs.id }).from(programs)
      const qs = await ctx.db
        .select({ id: questions.id })
        .from(questions)
        .where(eq(questions.status, 'approved'))
        .limit(qCount)
      if (qs.length === 0) throw new Error('No approved questions; run seed first')
      const now = Date.now()
      const [exam] = await ctx.db
        .insert(exams)
        .values({
          title: `Recompute bench ${new Date().toISOString()}`,
          status: 'closed',
          regStartAt: new Date(now - 86400_000),
          regEndAt: new Date(now - 7200_000),
          durationMin: 60,
          sections: [{ sectionCode: 'MATH', count: qs.length, difficultyMix: { easy: 0, medium: qs.length, hard: 0 } }],
          createdBy: creator.id,
        })
        .returning()
      const [slot] = await ctx.db
        .insert(examSlots)
        .values({
          examId: exam!.id,
          startAt: new Date(now - 4 * 3600_000),
          endAt: new Date(now - 3600_000),
          capacity: n + 10,
        })
        .returning()
      let t = performance.now()
      await seedSyntheticResults(ctx.db, {
        examId: exam!.id,
        slotId: slot!.id,
        n,
        programIds: progs.map((p) => p.id),
        questionIds: qs.map((q) => q.id),
      })
      // The synthetic sessions have an empty paper; give them a real one (same size as a live exam's) so the bench loads
      // what a production recompute loads.
      const opts = await ctx.db
        .select({ qid: questionOptions.questionId, id: questionOptions.id })
        .from(questionOptions)
        .where(
          inArray(
            questionOptions.questionId,
            qs.map((q) => q.id),
          ),
        )
      const paper = qs.map((q) => ({
        qid: q.id,
        version: 1,
        section: 'MATH',
        optionOrder: opts.filter((o) => o.qid === q.id).map((o) => o.id),
      }))
      await ctx.db.update(sessions).set({ paper }).where(eq(sessions.examId, exam!.id))
      console.log(`seeded ${n} results + ${n * qs.length} answers in ${Math.round(performance.now() - t)} ms`)
      const mb = (b: number) => Math.round(b / 1048576)
      const base = process.memoryUsage()
      let peakRss = base.rss
      let peakHeap = base.heapUsed
      const sample = setInterval(() => {
        const m = process.memoryUsage()
        peakRss = Math.max(peakRss, m.rss)
        peakHeap = Math.max(peakHeap, m.heapUsed)
      }, 100)
      t = performance.now()
      const run = await ctx.db
        .transaction((tx) =>
          recomputeExam(ctx, tx, exam!, { actorId: creator.id, reason: 'recompute-bench', pageSize }),
        )
        .finally(() => clearInterval(sample))
      const ms = Math.round(performance.now() - t)
      console.log(
        `recompute n=${n} page=${pageSize} q=${qs.length}: ${ms} ms, total ${run.total}, changed ${run.changed}; ` +
          `peak RSS ${mb(peakRss)} MB, peak heap ${mb(peakHeap)} MB (before: RSS ${mb(base.rss)} MB, heap ${mb(base.heapUsed)} MB)`,
      )
      console.log(`exam ${exam!.id}`)
      break
    }
    case 'analytics-refresh': {
      // Forced refresh of the §8.5 views (after a failover to the replica, or to check timing).
      const { refreshAnalytics } = await import('../core/analytics')
      console.log(await refreshAnalytics(ctx, { force: true }))
      break
    }
    case 'openapi': {
      // The API reference generated from the route schemas (D-06a); committed so changes show up in review.
      const { buildApp } = await import('../app')
      const { mkdirSync, writeFileSync } = await import('node:fs')
      const { dirname, resolve } = await import('node:path')
      const app = await buildApp(ctx, { logger: false, specOnly: true })
      await app.ready()
      const file = resolve(process.env.INIT_CWD ?? process.cwd(), flags.out ?? 'docs/api/openapi.json')
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, JSON.stringify(app.swagger(), null, 2) + '\n')
      await app.close()
      console.log(`openapi → ${file}`)
      break
    }
    case 'seed': {
      const { seedOrg, seedDevQuestions } = await import('@diu/db/seed')
      await seedOrg(ctx.db)
      if (!config.isProd && flags['org-only'] !== 'true') console.log(await seedDevQuestions(ctx.db))
      console.log('seeded')
      break
    }
    default:
      console.log(
        'Commands: create-admin [--email --name --password] · migrate · audit-verify · analytics-refresh · recompute-bench [--n --page --q] · load-prepare [--n] · seed [--org-only] · openapi [--out docs/api/openapi.json]',
      )
      process.exitCode = cmd ? 1 : 0
  }
} catch (e) {
  console.error((e as Error).message)
  process.exitCode = 1
} finally {
  await ctx.close()
}
