import pkg from 'node-sql-parser'

const { Parser } = pkg as unknown as {
  Parser: new () => { astify(s: string, o: object): unknown; tableList(s: string, o: object): string[] }
}
const parser = new Parser()

export const ASK_VIEWS = {
  v_results:
    'exam_id uuid, exam_title text, program_code text, department_code text, faculty_code text, total_score float, total_questions int, percentage float (0-100), eligibility text (ELIGIBLE|CONDITIONALLY_ELIGIBLE|NOT_ELIGIBLE), failed_sections text[], time_taken_sec int, disqualified bool, integrity_status text, result_status text (withheld|released), hsc_group text, ssc_gpa float, hsc_gpa float',
  v_section_scores:
    'exam_id uuid, program_code text, section_code text (MATH|LOGIC|IT|ENGLISH|BUSINESS), percent float, correct int, total int, disqualified bool',
  v_sessions:
    'exam_id uuid, program_code text, status text (active|submitted|expired|terminated|disqualified), risk_level text (low|medium|high), risk_score float, offline_total_sec int, resume_count int, started_at timestamptz, submitted_at timestamptz, violation_counts jsonb',
  v_registrations:
    'exam_id uuid, program_code text, department_code text, faculty_code text, status text, created_at timestamptz, email_verified bool',
  v_items:
    'question_id uuid, section_code text, difficulty text (easy|medium|hard), status text, served_count int, department_code text, p_correct float (0-1), discrimination float, avg_time_ms float',
} as const
export type AskView = keyof typeof ASK_VIEWS

const FORBIDDEN_FN =
  /\b(pg_\w+|dblink\w*|lo_\w+|set_config|current_setting|copy|query_to_xml|xpath|txid_\w+|inet_\w+|version)\s*\(/i

/**
 * "Ask the data" guard (AI-06): exactly one SELECT, only whitelisted views (unqualified), LIMIT ≤ 1000,
 * no dangerous functions. Returns the views used.
 */
export function guardSql(raw: string): { sql: string; views: AskView[] } {
  const sqlText = raw.trim().replace(/;\s*$/, '')
  if (sqlText.includes(';')) throw new Error('Only one statement is allowed')
  if (FORBIDDEN_FN.test(sqlText)) throw new Error('That function is not allowed')
  let ast: unknown
  try {
    ast = parser.astify(sqlText, { database: 'PostgresQL' })
  } catch {
    throw new Error('The query could not be parsed')
  }
  const stmts = Array.isArray(ast) ? ast : [ast]
  if (stmts.length !== 1) throw new Error('Only one statement is allowed')
  const st = stmts[0] as { type?: string; limit?: { value?: Array<{ value: number }> } | null; with?: unknown }
  if (st.type !== 'select') throw new Error('Only SELECT queries are allowed')
  const limit = st.limit?.value?.[0]?.value
  if (typeof limit !== 'number') throw new Error('The query must have a LIMIT')
  if (limit > 1000) throw new Error('LIMIT must be at most 1000')
  const tables = parser.tableList(sqlText, { database: 'PostgresQL' })
  const views: AskView[] = []
  for (const t of tables) {
    const [op, schema, name] = t.split('::')
    if (op !== 'select') throw new Error('Only SELECT queries are allowed')
    if (schema && schema !== 'null') throw new Error('Use view names without a schema')
    if (!name || !(name in ASK_VIEWS)) throw new Error(`Unknown view: ${name}`)
    views.push(name as AskView)
  }
  if (views.length === 0) throw new Error('The query must read at least one view')
  return { sql: sqlText, views: [...new Set(views)] }
}
