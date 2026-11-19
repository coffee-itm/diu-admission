import type { ErrorCode } from '@diu/schemas'

const STATUS: Record<ErrorCode, number> = {
  VALIDATION_FAILED: 400,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  RATE_LIMITED: 429,
  EMAIL_NOT_VERIFIED: 403,
  EXAM_NOT_OPEN: 409,
  ALREADY_ATTEMPTED: 409,
  SEB_REQUIRED: 403,
  SESSION_EXPIRED: 410,
  SESSION_TERMINATED: 410,
  RECONNECT_WINDOW_EXCEEDED: 403,
  STALE_SEQ: 409,
  RESULT_WITHHELD: 403,
  QUESTION_IN_USE: 409,
  EXAM_LOCKED: 409,
  INVALID_TRANSITION: 409,
  MFA_REQUIRED: 401,
  INTERNAL: 500,
}

export class AppError extends Error {
  readonly status: number
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly details?: unknown,
    status?: number,
  ) {
    super(message)
    this.status = status ?? STATUS[code]
  }
}

export const forbidden = (msg = 'You do not have permission to do that') => new AppError('FORBIDDEN', msg)
export const notFound = (what = 'Resource') => new AppError('NOT_FOUND', `${what} not found`)
export const unauthenticated = (msg = 'Authentication required') => new AppError('UNAUTHENTICATED', msg)
export const conflict = (msg: string, details?: unknown) => new AppError('CONFLICT', msg, details)
export const invalid = (msg: string, details?: unknown) => new AppError('VALIDATION_FAILED', msg, details)
