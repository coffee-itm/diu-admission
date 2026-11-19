// Domain constants shared by the API, worker and both apps. Pure data, no IO.

export const SECTION_CODES = ['MATH', 'LOGIC', 'IT', 'ENGLISH', 'BUSINESS'] as const
export type SectionCode = (typeof SECTION_CODES)[number]

export const SECTION_NAMES: Record<SectionCode, string> = {
  MATH: 'Mathematical Reasoning',
  LOGIC: 'Logical & Analytical Thinking',
  IT: 'Basic IT Literacy',
  ENGLISH: 'English Proficiency',
  BUSINESS: 'Business & Management Aptitude',
}

export const ROLES = ['admin', 'dean', 'dept_head', 'faculty_member', 'candidate'] as const
export type Role = (typeof ROLES)[number]
export const STAFF_ROLES = ['admin', 'dean', 'dept_head', 'faculty_member'] as const
export type StaffRole = (typeof STAFF_ROLES)[number]
/** Roles that must have TOTP enabled before they get an access token (F-AUTH-06). */
export const MFA_REQUIRED_ROLES: readonly Role[] = ['admin', 'dean', 'dept_head']

export const ROLE_LABELS: Record<Role, string> = {
  admin: 'Admin',
  dean: 'Dean',
  dept_head: 'Department Head',
  faculty_member: 'Faculty Member',
  candidate: 'Candidate',
}

export const SCOPE_TYPES = ['university', 'faculty', 'department'] as const
export type ScopeType = (typeof SCOPE_TYPES)[number]

export const DIFFICULTIES = ['easy', 'medium', 'hard'] as const
export type Difficulty = (typeof DIFFICULTIES)[number]

export const QUESTION_STATUSES = [
  'draft',
  'submitted',
  'dept_approved',
  'approved',
  'changes_requested',
  'rejected',
  'retired',
] as const
export type QuestionStatus = (typeof QUESTION_STATUSES)[number]

export const EXAM_STATUSES = ['draft', 'scheduled', 'live', 'closed', 'results_released', 'archived'] as const
export type ExamStatus = (typeof EXAM_STATUSES)[number]

export const SESSION_STATUSES = ['active', 'submitted', 'expired', 'terminated', 'disqualified'] as const
export type SessionStatus = (typeof SESSION_STATUSES)[number]

export const ELIGIBILITY = ['ELIGIBLE', 'CONDITIONALLY_ELIGIBLE', 'NOT_ELIGIBLE'] as const
export type Eligibility = (typeof ELIGIBILITY)[number]

export const SECURITY_PROFILES = ['LAB', 'REMOTE'] as const
export type SecurityProfile = (typeof SECURITY_PROFILES)[number]

export const HSC_GROUPS = ['science', 'business_studies', 'humanities', 'other'] as const

/** Exam timing (§11.3). */
export const DEADLINE_GRACE_MS = 30_000
export const HEARTBEAT_INTERVAL_MS = 5_000
export const OFFLINE_AFTER_MS = 15_000
export const DEFAULT_RECONNECT_LIMIT_SEC = 120

export const DEFAULT_DURATION_MIN = 54
export const DEFAULT_QUESTIONS_PER_SECTION = 10
