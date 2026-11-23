#!/usr/bin/env node
// Demo accounts for a fresh DIU Admission database (R-071 follow-up).
//
//   node scripts/demo-accounts.mjs
//
// Creates one active, verified account per role plus the demo candidate profile, and prints the credentials ONCE.
// Staff roles that require 2FA (admin, dean, dept_head) are pre-enrolled with a known TOTP secret, so the printed
// otpauth URLs can be added to any authenticator app without the in-app enrolment step.
//
// Idempotent: re-running updates the password/secret of an entry it owns and never touches other rows.
import { createCipheriv, randomBytes } from 'node:crypto'
import { createRequire } from 'node:module'

// argon2, otplib and postgres are declared by server/api, not the workspace root, so resolve them from there.
const require = createRequire(new URL('../server/api/package.json', import.meta.url))
const argon2 = require('argon2')
const { authenticator } = require('otplib')
const postgres = require('postgres')
const { v7: uuidv7 } = require('uuid')

const url = process.env.DATABASE_DIRECT_URL ?? process.env.DATABASE_URL
if (!url) throw new Error('DATABASE_URL is required')
const key = Buffer.from(process.env.APP_ENCRYPTION_KEY ?? '', 'base64')
if (key.length !== 32) throw new Error('APP_ENCRYPTION_KEY must be 32 bytes, base64')

const sql = postgres(url, { max: 1 })

// AES-256-GCM, base64url(iv ‖ tag ‖ ciphertext) — must match server/api/src/lib/crypto.ts.
const encrypt = (plaintext) => {
  const iv = randomBytes(12)
  const c = createCipheriv('aes-256-gcm', key, iv)
  const enc = Buffer.concat([c.update(plaintext), c.final()])
  return Buffer.concat([iv, c.getAuthTag(), enc]).toString('base64url')
}

const PASSWORD = 'Diu-Demo-2026!'

// One account per role. Passwords are identical on purpose: these are demo credentials, and the staff roles that
// matter carry 2FA anyway.
const ACCOUNTS = [
  { email: 'admin@diu.demo', name: 'Demo Admin', role: 'admin', scope: { type: 'university' } },
  { email: 'dean@diu.demo', name: 'Demo Dean', role: 'dean', scope: { type: 'faculty', faculty: 'FSIT' } },
  { email: 'head@diu.demo', name: 'Demo Dept Head', role: 'dept_head', scope: { type: 'department', dept: 'CSE' } },
  {
    email: 'faculty@diu.demo',
    name: 'Demo Faculty Member',
    role: 'faculty_member',
    scope: { type: 'department', dept: 'CSE' },
  },
  {
    email: 'staff@diu.demo',
    name: 'Demo Staff Member',
    role: 'faculty_member',
    scope: { type: 'department', dept: 'SWE' },
  },
  { email: 'candidate@diu.demo', name: 'Demo Candidate', role: 'candidate', scope: null },
]

const MFA_ROLES = new Set(['admin', 'dean', 'dept_head'])
const out = []

try {
  const faculties = await sql`select id, code from app.faculties`
  const departments = await sql`select id, code from app.departments`
  const programs = await sql`select id, code from app.programs`
  const facultyBy = Object.fromEntries(faculties.map((f) => [f.code, f.id]))
  const deptBy = Object.fromEntries(departments.map((d) => [d.code, d.id]))
  if (!facultyBy.FSIT || !deptBy.CSE || programs.length === 0)
    throw new Error('org seed missing — run the org seed first')

  const passwordHash = await argon2.hash(PASSWORD, {
    type: argon2.argon2id,
    memoryCost: 65_536,
    timeCost: 3,
    parallelism: 1,
  })

  for (const a of ACCOUNTS) {
    const secret = MFA_ROLES.has(a.role) ? authenticator.generateSecret() : null
    const values = {
      id: uuidv7(),
      email: a.email,
      name: a.name,
      password_hash: passwordHash,
      role: a.role,
      status: 'active',
      email_verified_at: new Date(),
      totp_secret_enc: secret ? encrypt(secret) : null,
      totp_enabled: false, // first 2FA verify flips this and issues recovery codes
      recovery_codes: sql.json([]),
      failed_logins: 0,
    }
    const [u] = await sql`
      insert into app.users ${sql(values)}
      on conflict (email) do update set
        name = excluded.name, password_hash = excluded.password_hash, role = excluded.role,
        status = 'active', email_verified_at = excluded.email_verified_at,
        totp_secret_enc = excluded.totp_secret_enc, totp_enabled = false, recovery_codes = '[]'::jsonb,
        failed_logins = 0, locked_until = null
      returning id`

    if (a.scope) {
      await sql`delete from app.staff_scopes where user_id = ${u.id}`
      await sql`insert into app.staff_scopes ${sql({
        id: uuidv7(),
        user_id: u.id,
        scope_type: a.scope.type,
        faculty_id: a.scope.faculty ? facultyBy[a.scope.faculty] : null,
        department_id: a.scope.dept ? deptBy[a.scope.dept] : null,
      })}`
    }
    if (a.role === 'candidate') {
      await sql`
        insert into app.candidate_profiles ${sql({
          user_id: u.id,
          full_name: a.name,
          phone: '+8801700000000',
          program_id: programs.find((p) => p.code === 'CSE').id,
          ssc_gpa: 5.0,
          hsc_gpa: 5.0,
          hsc_group: 'science',
        })}
        on conflict (user_id) do update set full_name = excluded.full_name, program_id = excluded.program_id`
    }
    out.push({ ...a, secret })
  }

  console.log('\n=== Demo accounts ===\n')
  console.log(`Password for every account:  ${PASSWORD}\n`)
  for (const a of out) {
    const scope = a.scope
      ? a.scope.type === 'university'
        ? 'University'
        : a.scope.type === 'faculty'
          ? `Faculty ${a.scope.faculty}`
          : `Department ${a.scope.dept}`
      : '—'
    console.log(`${a.role.padEnd(14)} ${a.email.padEnd(24)} ${scope}`)
    if (a.secret)
      console.log(
        `               2FA secret: ${a.secret}\n               otpauth://${authenticator.keyuri(a.email, 'DIU Admission', a.secret).replace('otpauth://', '')}`,
      )
  }
  console.log('\nThe three 2FA accounts show the code prompt after the password; add the otpauth URL above to an')
  console.log('authenticator app (or type the secret) and enter the 6-digit code. Faculty and staff do not need it.\n')
} finally {
  await sql.end()
}
