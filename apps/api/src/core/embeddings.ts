import { sql } from '@diu/db'
import type { Ctx } from './context'
import { embed, loadAi } from './ai'
import { loadQuestion } from '../modules/questions/service'

/** Embeds a question (stem + options) and stores the vector. No-op when no embedding model is configured. */
export async function embedQuestion(ctx: Ctx, id: string) {
  const { settings: s } = await loadAi(ctx)
  if (!s.enabled || !s.models.embedding) return false
  const r = await loadQuestion(ctx.db, id)
  const opts = await ctx.db.execute<{ text: string }>(
    sql`select text from app.question_options where question_id = ${id} order by label`,
  )
  const { vectors, model } = await embed(ctx, [`${r.q.stem}\n${opts.map((o) => o.text).join('\n')}`])
  await ctx.db.execute(
    sql`update app.questions set embedding = ${`[${vectors[0]!.join(',')}]`}::vector, embedding_model = ${model} where id = ${id}`,
  )
  return true
}

/** Similar approved/draft questions in the same section by cosine similarity (F-QB-07: warn ≥ 0.92). */
export async function similarTo(ctx: Ctx, id: string, limit = 5) {
  const rows = await ctx.db.execute<{ id: string; stem: string; status: string; similarity: number }>(sql`
    select q2.id, q2.stem, q2.status, (1 - (q2.embedding <=> q1.embedding))::float as similarity
    from app.questions q1 join app.questions q2 on q2.section_id = q1.section_id and q2.id <> q1.id
      and q2.embedding is not null and q2.embedding_model = q1.embedding_model and q2.status <> 'retired'
    where q1.id = ${id} and q1.embedding is not null and vector_dims(q2.embedding) = vector_dims(q1.embedding)
    order by q2.embedding <=> q1.embedding limit ${limit}`)
  return rows.map((r) => ({ ...r, duplicate: r.similarity >= 0.92 }))
}

/** Backfill (worker, every 10 min): embed approved/draft questions that have no vector yet. */
export async function backfillEmbeddings(ctx: Ctx, limit = 50) {
  const { settings: s } = await loadAi(ctx)
  if (!s.enabled || !s.models.embedding) return 0
  const rows = await ctx.db.execute<{ id: string }>(
    sql`select id from app.questions where embedding is null and status <> 'retired' limit ${limit}`,
  )
  let n = 0
  for (const r of rows) if (await embedQuestion(ctx, r.id).catch(() => false)) n++
  return n
}
