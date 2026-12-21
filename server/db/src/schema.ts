import { sql } from 'drizzle-orm'
import {
  bigint,
  bigserial,
  boolean,
  check,
  customType,
  index,
  integer,
  jsonb,
  numeric,
  pgSchema,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { v7 as uuidv7 } from 'uuid'

// All tables live in schema `app` (§8, §8.3). UUIDv7 keys generated in the app.
export const app = pgSchema('app')

const citext = customType<{ data: string }>({ dataType: () => 'citext' })
const bytea = customType<{ data: Buffer }>({ dataType: () => 'bytea' })

const id = () =>
  uuid('id')
    .primaryKey()
    .$defaultFn(() => uuidv7())
const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' })
const timestamps = {
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at')
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
}

export const roleEnum = app.enum('role', ['admin', 'dean', 'dept_head', 'faculty_member', 'candidate'])
export const scopeTypeEnum = app.enum('scope_type', ['university', 'faculty', 'department'])
export const difficultyEnum = app.enum('difficulty', ['easy', 'medium', 'hard'])
export const questionStatusEnum = app.enum('question_status', [
  'draft',
  'submitted',
  'dept_approved',
  'approved',
  'changes_requested',
  'rejected',
  'retired',
])
export const examStatusEnum = app.enum('exam_status', [
  'draft',
  'scheduled',
  'live',
  'closed',
  'results_released',
  'archived',
])
export const sessionStatusEnum = app.enum('session_status', [
  'active',
  'submitted',
  'expired',
  'terminated',
  'disqualified',
])
export const securityProfileEnum = app.enum('security_profile', ['LAB', 'REMOTE'])

// --- Identity & org ------------------------------------------------------------------------------------------

export const faculties = app.table('faculties', {
  id: id(),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  ...timestamps,
})

export const departments = app.table(
  'departments',
  {
    id: id(),
    facultyId: uuid('faculty_id')
      .notNull()
      .references(() => faculties.id),
    code: text('code').notNull(),
    name: text('name').notNull(),
    ...timestamps,
  },
  (t) => [uniqueIndex('departments_faculty_code_uq').on(t.facultyId, t.code)],
)

export const programs = app.table('programs', {
  id: id(),
  departmentId: uuid('department_id')
    .notNull()
    .references(() => departments.id),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  active: boolean('active').notNull().default(true),
  ...timestamps,
})

export const users = app.table(
  'users',
  {
    id: id(),
    email: citext('email').notNull().unique(),
    name: text('name').notNull(),
    passwordHash: text('password_hash').notNull(),
    role: roleEnum('role').notNull(),
    status: text('status').notNull().default('active'),
    emailVerifiedAt: ts('email_verified_at'),
    totpSecretEnc: text('totp_secret_enc'),
    totpEnabled: boolean('totp_enabled').notNull().default(false),
    recoveryCodes: jsonb('recovery_codes').$type<string[]>().notNull().default([]),
    failedLogins: integer('failed_logins').notNull().default(0),
    lockedUntil: ts('locked_until'),
    lastLoginAt: ts('last_login_at'),
    ...timestamps,
  },
  (t) => [check('users_status_ck', sql`${t.status} in ('active','disabled')`)],
)

export const staffScopes = app.table(
  'staff_scopes',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    scopeType: scopeTypeEnum('scope_type').notNull(),
    facultyId: uuid('faculty_id').references(() => faculties.id),
    departmentId: uuid('department_id').references(() => departments.id),
    ...timestamps,
  },
  (t) => [
    index('staff_scopes_user_idx').on(t.userId),
    check(
      'staff_scopes_shape_ck',
      sql`(${t.scopeType} = 'university' and ${t.facultyId} is null and ${t.departmentId} is null)
        or (${t.scopeType} = 'faculty' and ${t.facultyId} is not null and ${t.departmentId} is null)
        or (${t.scopeType} = 'department' and ${t.departmentId} is not null)`,
    ),
  ],
)

export const candidateProfiles = app.table(
  'candidate_profiles',
  {
    userId: uuid('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    fullName: text('full_name').notNull(),
    phone: text('phone').notNull(),
    programId: uuid('program_id')
      .notNull()
      .references(() => programs.id),
    sscGpa: numeric('ssc_gpa', { precision: 3, scale: 2, mode: 'number' }).notNull(),
    hscGpa: numeric('hsc_gpa', { precision: 3, scale: 2, mode: 'number' }).notNull(),
    hscGroup: text('hsc_group').notNull(),
    ...timestamps,
  },
  (t) => [
    check('candidate_gpa_ck', sql`${t.sscGpa} between 0 and 5 and ${t.hscGpa} between 0 and 5`),
    index('candidate_profiles_program_idx').on(t.programId),
  ],
)

export const refreshTokens = app.table(
  'refresh_tokens',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    familyId: uuid('family_id').notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    client: text('client').notNull(),
    expiresAt: ts('expires_at').notNull(),
    usedAt: ts('used_at'),
    revokedAt: ts('revoked_at'),
    ip: text('ip'),
    userAgent: text('user_agent'),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [index('refresh_tokens_user_idx').on(t.userId), index('refresh_tokens_family_idx').on(t.familyId)],
)

export const otpCodes = app.table(
  'otp_codes',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    purpose: text('purpose').notNull(),
    codeHash: text('code_hash').notNull(),
    expiresAt: ts('expires_at').notNull(),
    attempts: smallint('attempts').notNull().default(0),
    consumedAt: ts('consumed_at'),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [
    index('otp_user_purpose_idx').on(t.userId, t.purpose),
    check('otp_purpose_ck', sql`${t.purpose} in ('verify_email','reset_password')`),
  ],
)

export const invitations = app.table('invitations', {
  id: id(),
  email: citext('email').notNull(),
  name: text('name').notNull(),
  role: roleEnum('role').notNull(),
  scope: jsonb('scope')
    .$type<{ type: 'university' | 'faculty' | 'department'; facultyId?: string | null; departmentId?: string | null }>()
    .notNull(),
  invitedBy: uuid('invited_by')
    .notNull()
    .references(() => users.id),
  tokenHash: text('token_hash').notNull().unique(),
  expiresAt: ts('expires_at').notNull(),
  acceptedAt: ts('accepted_at'),
  revokedAt: ts('revoked_at'),
  ...timestamps,
})

// --- Question bank -------------------------------------------------------------------------------------------

export const sections = app.table('sections', {
  id: id(),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  sort: smallint('sort').notNull().default(0),
  ...timestamps,
})

export const questions = app.table(
  'questions',
  {
    id: id(),
    sectionId: uuid('section_id')
      .notNull()
      .references(() => sections.id),
    departmentId: uuid('department_id')
      .notNull()
      .references(() => departments.id),
    authorId: uuid('author_id')
      .notNull()
      .references(() => users.id),
    status: questionStatusEnum('status').notNull().default('draft'),
    stem: text('stem').notNull(),
    imageKey: text('image_key'),
    difficulty: difficultyEnum('difficulty').notNull(),
    explanation: text('explanation').notNull().default(''),
    tags: text('tags')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    version: integer('version').notNull().default(1),
    parentId: uuid('parent_id'),
    // Dimension-free so any provider's embedding model works (exact cosine search; see STATUS.md).
    embedding: customType<{ data: number[]; driverData: string }>({
      dataType: () => 'vector',
      toDriver: (v) => `[${v.join(',')}]`,
      fromDriver: (v) => JSON.parse(v) as number[],
    })('embedding'),
    embeddingModel: text('embedding_model'),
    servedCount: integer('served_count').notNull().default(0),
    stats: jsonb('stats').$type<Record<string, number>>().notNull().default({}),
    ...timestamps,
  },
  (t) => [
    index('questions_status_section_difficulty_idx').on(t.status, t.sectionId, t.difficulty),
    index('questions_department_idx').on(t.departmentId),
    index('questions_author_idx').on(t.authorId),
    check('questions_stem_len_ck', sql`char_length(${t.stem}) between 5 and 2000`),
  ],
)

/** Answer keys live here, separately. Candidate code paths never select `is_correct`. */
export const questionOptions = app.table(
  'question_options',
  {
    id: id(),
    questionId: uuid('question_id')
      .notNull()
      .references(() => questions.id, { onDelete: 'cascade' }),
    label: text('label').notNull(),
    text: text('text').notNull(),
    isCorrect: boolean('is_correct').notNull().default(false),
  },
  (t) => [
    uniqueIndex('question_options_label_uq').on(t.questionId, t.label),
    check('question_options_label_ck', sql`${t.label} in ('a','b','c','d')`),
  ],
)

export const questionReviews = app.table(
  'question_reviews',
  {
    id: id(),
    questionId: uuid('question_id')
      .notNull()
      .references(() => questions.id, { onDelete: 'cascade' }),
    stage: text('stage').notNull(),
    reviewerId: uuid('reviewer_id')
      .notNull()
      .references(() => users.id),
    decision: text('decision').notNull(),
    fromStatus: questionStatusEnum('from_status').notNull(),
    toStatus: questionStatusEnum('to_status').notNull(),
    comment: text('comment').notNull().default(''),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [
    index('question_reviews_question_idx').on(t.questionId),
    check('question_reviews_stage_ck', sql`${t.stage} in ('author','dept','dean')`),
    check(
      'question_reviews_decision_ck',
      sql`${t.decision} in ('submit','approve','changes_requested','reject','retire')`,
    ),
  ],
)

export const questionComments = app.table('question_comments', {
  id: id(),
  questionId: uuid('question_id')
    .notNull()
    .references(() => questions.id, { onDelete: 'cascade' }),
  authorId: uuid('author_id')
    .notNull()
    .references(() => users.id),
  body: text('body').notNull(),
  resolved: boolean('resolved').notNull().default(false),
  ...timestamps,
})

// --- Exams & sessions ----------------------------------------------------------------------------------------

export type ExamSectionSpec = {
  sectionCode: string
  count: number
  difficultyMix: { easy?: number; medium?: number; hard?: number }
}

export const exams = app.table(
  'exams',
  {
    id: id(),
    title: text('title').notNull(),
    status: examStatusEnum('status').notNull().default('draft'),
    regStartAt: ts('reg_start_at').notNull(),
    regEndAt: ts('reg_end_at').notNull(),
    durationMin: integer('duration_min').notNull(),
    sections: jsonb('sections').$type<ExamSectionSpec[]>().notNull(),
    thresholds: jsonb('thresholds').$type<Record<string, number>>().notNull().default({}),
    programOverrides: jsonb('program_overrides').$type<Record<string, Record<string, number>>>().notNull().default({}),
    securityProfile: securityProfileEnum('security_profile').notNull().default('REMOTE'),
    violationPolicy: jsonb('violation_policy').$type<Record<string, unknown>>().notNull().default({}),
    reconnectLimitSec: integer('reconnect_limit_sec').notNull().default(120),
    maxTotalOfflineSec: integer('max_total_offline_sec'),
    webcamRequired: boolean('webcam_required').notNull().default(false),
    renderMode: text('render_mode').notNull().default('text'),
    sebConfigKeyEnc: text('seb_config_key_enc'),
    /** LAB: allowed client networks (CIDR), empty = any (§12.1). */
    ipAllowlist: text('ip_allowlist')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    releaseAt: ts('release_at'),
    releasedAt: ts('released_at'),
    analysedAt: ts('analysed_at'),
    includeSummaryInEmail: boolean('include_summary_in_email').notNull().default(false),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    ...timestamps,
  },
  (t) => [
    check('exams_duration_ck', sql`${t.durationMin} > 0`),
    check('exams_reg_window_ck', sql`${t.regEndAt} > ${t.regStartAt}`),
    check('exams_render_mode_ck', sql`${t.renderMode} in ('text','image')`),
  ],
)

export const examSlots = app.table(
  'exam_slots',
  {
    id: id(),
    examId: uuid('exam_id')
      .notNull()
      .references(() => exams.id, { onDelete: 'cascade' }),
    startAt: ts('start_at').notNull(),
    endAt: ts('end_at').notNull(),
    capacity: integer('capacity').notNull(),
    location: text('location'),
    ...timestamps,
  },
  (t) => [index('exam_slots_exam_idx').on(t.examId), check('exam_slots_window_ck', sql`${t.endAt} > ${t.startAt}`)],
)

export const registrations = app.table(
  'registrations',
  {
    id: id(),
    examId: uuid('exam_id')
      .notNull()
      .references(() => exams.id),
    slotId: uuid('slot_id')
      .notNull()
      .references(() => examSlots.id),
    candidateId: uuid('candidate_id')
      .notNull()
      .references(() => users.id),
    seat: text('seat'),
    status: text('status').notNull().default('registered'),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('registrations_exam_candidate_uq').on(t.examId, t.candidateId),
    index('registrations_exam_status_idx').on(t.examId, t.status),
    index('registrations_slot_idx').on(t.slotId),
  ],
)

export type PaperItem = { qid: string; version: number; section: string; optionOrder: string[] }

export const sessions = app.table(
  'sessions',
  {
    id: id(),
    registrationId: uuid('registration_id')
      .notNull()
      .unique()
      .references(() => registrations.id),
    examId: uuid('exam_id')
      .notNull()
      .references(() => exams.id),
    candidateId: uuid('candidate_id')
      .notNull()
      .references(() => users.id),
    status: sessionStatusEnum('status').notNull().default('active'),
    startedAt: ts('started_at').notNull(),
    deadlineAt: ts('deadline_at').notNull(),
    submittedAt: ts('submitted_at'),
    paper: jsonb('paper').$type<PaperItem[]>().notNull(),
    sessionKeyEnc: text('session_key_enc').notNull(),
    deviceId: text('device_id').notNull(),
    ip: text('ip'),
    userAgent: text('user_agent'),
    sebVerified: boolean('seb_verified').notNull().default(false),
    declarationAt: ts('declaration_at').notNull(),
    lastSeq: integer('last_seq').notNull().default(0),
    offlineTotalSec: integer('offline_total_sec').notNull().default(0),
    resumeCount: integer('resume_count').notNull().default(0),
    riskScore: numeric('risk_score', { precision: 8, scale: 2, mode: 'number' }).notNull().default(0),
    riskLevel: text('risk_level').notNull().default('low'),
    violationCounts: jsonb('violation_counts').$type<Record<string, number>>().notNull().default({}),
    terminatedReason: text('terminated_reason'),
    extendedSec: integer('extended_sec').notNull().default(0),
    ...timestamps,
  },
  (t) => [
    index('sessions_status_deadline_idx').on(t.status, t.deadlineAt),
    index('sessions_exam_idx').on(t.examId),
    index('sessions_candidate_idx').on(t.candidateId),
    check('sessions_deadline_ck', sql`${t.deadlineAt} > ${t.startedAt}`),
    check('sessions_risk_level_ck', sql`${t.riskLevel} in ('low','medium','high')`),
  ],
)

// Keep the identity of each edit even after a later edit replaces the same answer.
export const sessionEditReceipts = app.table(
  'session_edit_receipts',
  {
    sessionId: uuid('session_id')
      .notNull()
      .references(() => sessions.id, { onDelete: 'cascade' }),
    seq: integer('seq').notNull(),
    digest: text('digest').notNull(),
  },
  (t) => [primaryKey({ columns: [t.sessionId, t.seq] })],
)

export const sessionAnswers = app.table(
  'session_answers',
  {
    sessionId: uuid('session_id')
      .notNull()
      .references(() => sessions.id, { onDelete: 'cascade' }),
    questionId: uuid('question_id')
      .notNull()
      .references(() => questions.id),
    optionId: uuid('option_id'),
    flagged: boolean('flagged').notNull().default(false),
    visited: boolean('visited').notNull().default(true),
    timeMs: integer('time_ms').notNull().default(0),
    seq: integer('seq').notNull().default(0),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.sessionId, t.questionId] })],
)

/** Append-only, hash-chained per session (§12.2). UPDATE/DELETE blocked by trigger and grants. */
export const sessionEvents = app.table(
  'session_events',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    sessionId: uuid('session_id')
      .notNull()
      .references(() => sessions.id),
    type: text('type').notNull(),
    seq: integer('seq'),
    clientTs: ts('client_ts'),
    serverTs: ts('server_ts').notNull().defaultNow(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
    prevHash: text('prev_hash').notNull(),
    hash: text('hash').notNull(),
  },
  (t) => [index('session_events_session_idx').on(t.sessionId, t.id)],
)

export const disconnects = app.table(
  'disconnects',
  {
    id: id(),
    sessionId: uuid('session_id')
      .notNull()
      .references(() => sessions.id),
    offlineAt: ts('offline_at').notNull(),
    onlineAt: ts('online_at'),
    serverGapSec: integer('server_gap_sec'),
    clientGapSec: integer('client_gap_sec'),
    decision: text('decision'),
    ...timestamps,
  },
  (t) => [
    index('disconnects_session_idx').on(t.sessionId),
    check(
      'disconnects_decision_ck',
      sql`${t.decision} is null or ${t.decision} in ('resumed','disqualified','admin_allowed','expired')`,
    ),
  ],
)

export const proctorSnapshots = app.table('proctor_snapshots', {
  id: id(),
  sessionId: uuid('session_id')
    .notNull()
    .references(() => sessions.id),
  takenAt: ts('taken_at').notNull(),
  objectKey: text('object_key').notNull(),
  flags: text('flags')
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  createdAt: ts('created_at').notNull().defaultNow(),
})

// --- Results & integrity -------------------------------------------------------------------------------------

export const results = app.table(
  'results',
  {
    id: id(),
    sessionId: uuid('session_id')
      .notNull()
      .unique()
      .references(() => sessions.id),
    examId: uuid('exam_id')
      .notNull()
      .references(() => exams.id),
    candidateId: uuid('candidate_id')
      .notNull()
      .references(() => users.id),
    programId: uuid('program_id')
      .notNull()
      .references(() => programs.id),
    sectionScores: jsonb('section_scores')
      .$type<Record<string, { correct: number; wrong: number; total: number; score: number; percent: number }>>()
      .notNull(),
    totalScore: numeric('total_score', { precision: 8, scale: 2, mode: 'number' }).notNull(),
    totalQuestions: integer('total_questions').notNull(),
    percentage: numeric('percentage', { precision: 5, scale: 2, mode: 'number' }).notNull(),
    eligibility: text('eligibility').notNull(),
    failedSections: text('failed_sections')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    timeTakenSec: integer('time_taken_sec').notNull(),
    submittedAt: ts('submitted_at').notNull(),
    thresholdsUsed: jsonb('thresholds_used').$type<Record<string, number>>().notNull(),
    status: text('status').notNull().default('withheld'),
    disqualified: boolean('disqualified').notNull().default(false),
    integrityStatus: text('integrity_status').notNull().default('clear'),
    history: jsonb('history').$type<Array<Record<string, unknown>>>().notNull().default([]),
    ...timestamps,
  },
  (t) => [
    index('results_merit_idx').on(t.examId, t.programId, t.percentage.desc(), t.timeTakenSec),
    index('results_candidate_idx').on(t.candidateId),
    check('results_percentage_ck', sql`${t.percentage} between 0 and 100`),
    check('results_status_ck', sql`${t.status} in ('withheld','released')`),
    check('results_eligibility_ck', sql`${t.eligibility} in ('ELIGIBLE','CONDITIONALLY_ELIGIBLE','NOT_ELIGIBLE')`),
    check(
      'results_integrity_ck',
      sql`${t.integrityStatus} in ('clear','flagged','pending_review','cleared','suspicious','disqualified')`,
    ),
  ],
)

export const integrityReviews = app.table('integrity_reviews', {
  id: id(),
  sessionId: uuid('session_id')
    .notNull()
    .references(() => sessions.id),
  reviewerId: uuid('reviewer_id')
    .notNull()
    .references(() => users.id),
  decision: text('decision').notNull(),
  binding: boolean('binding').notNull().default(true),
  note: text('note').notNull(),
  aiSummary: text('ai_summary'),
  createdAt: ts('created_at').notNull().defaultNow(),
})

export const resultReleases = app.table('result_releases', {
  id: id(),
  examId: uuid('exam_id')
    .notNull()
    .references(() => exams.id),
  scheduledAt: ts('scheduled_at').notNull(),
  executedAt: ts('executed_at'),
  executedBy: uuid('executed_by').references(() => users.id),
  counts: jsonb('counts').$type<Record<string, number>>().notNull().default({}),
  status: text('status').notNull().default('scheduled'),
  createdAt: ts('created_at').notNull().defaultNow(),
})

export const notifications = app.table(
  'notifications',
  {
    id: id(),
    userId: uuid('user_id').references(() => users.id),
    toEmail: text('to_email').notNull(),
    examId: uuid('exam_id'),
    channel: text('channel').notNull().default('email'),
    template: text('template').notNull(),
    status: text('status').notNull().default('queued'),
    providerId: text('provider_id'),
    attempts: integer('attempts').notNull().default(0),
    lastError: text('last_error'),
    ...timestamps,
  },
  (t) => [
    index('notifications_status_idx').on(t.status),
    index('notifications_exam_idx').on(t.examId, t.template),
    check('notifications_status_ck', sql`${t.status} in ('queued','sent','failed','bounced')`),
  ],
)

// --- System --------------------------------------------------------------------------------------------------

export const settings = app.table('settings', {
  key: text('key').primaryKey(),
  value: jsonb('value').$type<Record<string, unknown>>().notNull().default({}),
  secretEnc: bytea('secret_enc'),
  updatedAt: ts('updated_at').notNull().defaultNow(),
})

export const aiJobs = app.table('ai_jobs', {
  id: id(),
  type: text('type').notNull(),
  requestedBy: uuid('requested_by').references(() => users.id),
  input: jsonb('input').notNull().default({}),
  output: jsonb('output'),
  model: text('model'),
  tokensIn: integer('tokens_in'),
  tokensOut: integer('tokens_out'),
  costEstimate: numeric('cost_estimate', { precision: 10, scale: 4, mode: 'number' }),
  status: text('status').notNull().default('queued'),
  ...timestamps,
})

/** Append-only, globally hash-chained (§13.6). */
export const auditLogs = app.table(
  'audit_logs',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    actorId: uuid('actor_id'),
    action: text('action').notNull(),
    entity: text('entity').notNull(),
    entityId: text('entity_id'),
    diff: jsonb('diff').notNull().default({}),
    ip: text('ip'),
    at: ts('at').notNull().defaultNow(),
    prevHash: text('prev_hash').notNull(),
    hash: text('hash').notNull(),
  },
  (t) => [index('audit_logs_entity_idx').on(t.entity, t.entityId), index('audit_logs_at_idx').on(t.at)],
)

export const auditAnchors = app.table('audit_anchors', {
  id: id(),
  lastAuditId: bigint('last_audit_id', { mode: 'number' }).notNull(),
  hash: text('hash').notNull(),
  anchoredAt: ts('anchored_at').notNull().defaultNow(),
})
