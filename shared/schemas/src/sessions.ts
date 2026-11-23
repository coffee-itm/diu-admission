import { z } from 'zod'
import { uuid } from './common'

export const startSessionBody = z.object({
  examId: uuid,
  deviceId: z.string().min(8).max(64),
  declarationAccepted: z.literal(true),
  webcamGranted: z.boolean().default(false),
})

export const paperItemState = z.object({
  index: z.number(),
  qid: uuid,
  section: z.string(),
  answered: z.boolean(),
  flagged: z.boolean(),
  visited: z.boolean(),
  optionId: uuid.nullable(),
})

export const sessionState = z.object({
  sessionId: uuid,
  examId: uuid,
  examTitle: z.string(),
  status: z.enum(['active', 'submitted', 'expired', 'terminated', 'disqualified']),
  startedAt: z.string(),
  deadlineAt: z.string(),
  lastSeq: z.number(),
  sections: z.array(z.object({ code: z.string(), name: z.string(), count: z.number(), start: z.number() })),
  items: z.array(paperItemState),
  remaining: z.record(z.string(), z.number()),
  watermark: z.string(),
  securityProfile: z.enum(['LAB', 'REMOTE']),
  releaseAt: z.string().nullable(),
  focusLostGraceMs: z.number(),
  webcamRequired: z.boolean(),
  renderMode: z.enum(['text', 'image']),
})
export type SessionState = z.infer<typeof sessionState>

export const startSessionResponse = sessionState.extend({ sessionKey: z.string(), resumed: z.boolean() })
export type StartSessionResponse = z.infer<typeof startSessionResponse>

/**
 * Candidate question view (§11.2). This schema has NO correct flag and NO explanation — the response serializer
 * strips anything not listed here, so the key can't leak even if a query selects it.
 */
export const candidateQuestion = z.strictObject({
  index: z.number(),
  qid: uuid,
  section: z.string(),
  stem: z.string(),
  options: z.array(z.strictObject({ id: uuid, label: z.string(), text: z.string() })),
  selected: uuid.nullable(),
  flagged: z.boolean(),
  /** Presigned, short-lived. */
  imageUrl: z.string().nullable(),
  /** render_mode = image: stem/option text are empty; fetch /questions/:index/image instead. */
  imageMode: z.boolean(),
})
export type CandidateQuestion = z.infer<typeof candidateQuestion>

// --- WebSocket exam channel (§10.3) ---------------------------------------------------------------------------

export const wsAnswer = z.object({
  t: z.literal('answer'),
  seq: z.number().int().positive(),
  qid: uuid,
  opt: uuid.nullable(),
  timeMs: z.number().int().min(0).max(36_000_000),
})
export const wsFlag = z.object({ t: z.literal('flag'), seq: z.number().int().positive(), qid: uuid, on: z.boolean() })
export const wsNav = z.object({ t: z.literal('nav'), seq: z.number().int().positive(), index: z.number().int().min(0) })
export const wsEvent = z.object({
  t: z.literal('event'),
  seq: z.number().int().positive(),
  type: z.string().min(2).max(40),
  clientTs: z.number(),
  data: z.record(z.string(), z.unknown()).default({}),
})
export const wsHeartbeat = z.object({
  t: z.literal('hb'),
  seq: z.number().int().positive(),
  clientTs: z.number(),
  focused: z.boolean(),
  visible: z.boolean(),
  fullscreen: z.boolean(),
})
export const stateMessage = z.discriminatedUnion('t', [wsAnswer, wsFlag, wsNav, wsEvent, wsHeartbeat])
export type StateMessage = z.infer<typeof stateMessage>

export const offlineLogEntry = z.object({
  offlineAt: z.number(),
  onlineAt: z.number(),
  events: z.array(z.object({ type: z.string(), at: z.number() })).max(500),
})
export const wsHello = z.object({
  t: z.literal('hello'),
  sessionId: uuid,
  token: z.string(),
  deviceId: z.string().min(8).max(64),
  lastSeq: z.number().int().min(0),
  offlineLog: z.object({ entries: z.array(offlineLogEntry).max(100), mac: z.string() }).optional(),
})

/** Signed envelope: `p` is the JSON-encoded message, `mac` = HMAC-SHA256(sessionKey, p) as base64url. */
export const signedEnvelope = z.object({ p: z.string().max(16_384), mac: z.string().max(128) })

export const restStateBody = z.object({ messages: z.array(signedEnvelope).min(1).max(200) })

export type ServerMessage =
  | { t: 'welcome'; serverTime: string; deadline: string; lastSeq: number; remaining: Record<string, number> }
  | { t: 'ack'; seq: number }
  | { t: 'nack'; seq: number; code: string }
  | { t: 'time'; serverTime: string; deadline: string }
  | { t: 'warn'; message: string; level: 'info' | 'warning' | 'final'; remaining?: Record<string, number> }
  | { t: 'policy'; remaining: Record<string, number> }
  | { t: 'terminated'; reason: string }
  | { t: 'submitted'; reason: string }
  | { t: 'kicked' }
  | { t: 'error'; code: string; message: string }
