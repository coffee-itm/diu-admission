import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { z } from 'zod'
import { asc, departments, eq, faculties, programs } from '@diu/db'
import { departmentBody, facultyBody, patchOf, programBody } from '@diu/schemas'
import { writeAudit } from '../../core/audit'
import { AppError, notFound } from '../../lib/errors'
import { ok } from '../../lib/http'

const idParam = z.object({ id: z.uuid() })

const routes: FastifyPluginAsyncZod = async (app) => {
  const ctx = app.ctx

  // Public program list for sign-up (F-AD-02).
  app.get('/programs/public', { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }, async (_req, reply) => {
    const rows = await ctx.db
      .select({
        id: programs.id,
        code: programs.code,
        name: programs.name,
        department: departments.name,
        faculty: faculties.name,
      })
      .from(programs)
      .innerJoin(departments, eq(departments.id, programs.departmentId))
      .innerJoin(faculties, eq(faculties.id, departments.facultyId))
      .where(eq(programs.active, true))
      .orderBy(asc(faculties.name), asc(programs.name))
    reply.header('cache-control', 'public, max-age=300')
    return ok(rows)
  })

  app.get('/org/tree', { onRequest: app.guard('org.view') }, async () => {
    const [f, d, p] = await Promise.all([
      ctx.db.select().from(faculties).orderBy(asc(faculties.name)),
      ctx.db.select().from(departments).orderBy(asc(departments.name)),
      ctx.db.select().from(programs).orderBy(asc(programs.name)),
    ])
    return ok(
      f.map((fac) => ({
        id: fac.id,
        code: fac.code,
        name: fac.name,
        departments: d
          .filter((x) => x.facultyId === fac.id)
          .map((dep) => ({
            id: dep.id,
            code: dep.code,
            name: dep.name,
            programs: p
              .filter((x) => x.departmentId === dep.id)
              .map((pr) => ({ id: pr.id, code: pr.code, name: pr.name, active: pr.active })),
          })),
      })),
    )
  })

  const audited = async (
    actorId: string,
    ip: string,
    action: string,
    entity: string,
    entityId: string,
    diff: Record<string, unknown>,
  ) => writeAudit(ctx.db, { actorId, action, entity, entityId, diff, ip })

  const unique = (e: unknown) => {
    if (
      (e as { cause?: { code?: string }; code?: string })?.cause?.code === '23505' ||
      (e as { code?: string })?.code === '23505'
    )
      throw new AppError('CONFLICT', 'Code already exists')
    throw e
  }

  app.post('/faculties', { onRequest: app.guard('org.manage'), schema: { body: facultyBody } }, async (req, reply) => {
    const [row] = await ctx.db.insert(faculties).values(req.body).returning().catch(unique)
    await audited(req.actor!.id, req.ip, 'faculty.create', 'faculty', row!.id, req.body)
    return reply.status(201).send(ok(row))
  })
  app.patch(
    '/faculties/:id',
    { onRequest: app.guard('org.manage'), schema: { params: idParam, body: patchOf(facultyBody) } },
    async (req) => {
      const [row] = await ctx.db
        .update(faculties)
        .set(req.body)
        .where(eq(faculties.id, req.params.id))
        .returning()
        .catch(unique)
      if (!row) throw notFound('Faculty')
      await audited(req.actor!.id, req.ip, 'faculty.update', 'faculty', row.id, req.body)
      return ok(row)
    },
  )
  app.post(
    '/departments',
    { onRequest: app.guard('org.manage'), schema: { body: departmentBody } },
    async (req, reply) => {
      const [row] = await ctx.db.insert(departments).values(req.body).returning().catch(unique)
      await audited(req.actor!.id, req.ip, 'department.create', 'department', row!.id, req.body)
      return reply.status(201).send(ok(row))
    },
  )
  app.patch(
    '/departments/:id',
    { onRequest: app.guard('org.manage'), schema: { params: idParam, body: patchOf(departmentBody) } },
    async (req) => {
      const [row] = await ctx.db
        .update(departments)
        .set(req.body)
        .where(eq(departments.id, req.params.id))
        .returning()
        .catch(unique)
      if (!row) throw notFound('Department')
      await audited(req.actor!.id, req.ip, 'department.update', 'department', row.id, req.body)
      return ok(row)
    },
  )
  app.post('/programs', { onRequest: app.guard('org.manage'), schema: { body: programBody } }, async (req, reply) => {
    const [row] = await ctx.db.insert(programs).values(req.body).returning().catch(unique)
    await audited(req.actor!.id, req.ip, 'program.create', 'program', row!.id, req.body)
    return reply.status(201).send(ok(row))
  })
  app.patch(
    '/programs/:id',
    { onRequest: app.guard('org.manage'), schema: { params: idParam, body: patchOf(programBody) } },
    async (req) => {
      const [row] = await ctx.db
        .update(programs)
        .set(req.body)
        .where(eq(programs.id, req.params.id))
        .returning()
        .catch(unique)
      if (!row) throw notFound('Program')
      await audited(req.actor!.id, req.ip, 'program.update', 'program', row.id, req.body)
      return ok(row)
    },
  )
}
export default routes
