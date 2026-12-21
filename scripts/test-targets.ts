/** External test stacks must opt in with distinct DB, queue DB and bucket names.
 * Match raw strings: driver query options can override a parsed URL's host/database. */
export function assertDisposable(env: Record<string, string | undefined>, suite: 'test' | 'e2e') {
  const host = '(?:localhost|127\\.0\\.0\\.1):[1-9]\\d{0,4}'
  const credentials = '(?:[\\w.%~-]*:[\\w.%~-]+@)?'
  const db = env.DATABASE_URL
  if (!db || !new RegExp(`^postgres(?:ql)?://${credentials}${host}/diu_${suite}$`).test(db))
    throw new Error(`Use a disposable local diu_${suite} database without query options`)
  if (!new RegExp(`^redis://${credentials}${host}/${suite === 'test' ? 15 : 14}$`).test(env.VALKEY_URL ?? ''))
    throw new Error('Use dedicated local Valkey /15 (integration) or /14 (E2E)')
  if (env.S3_BUCKET !== `diu-${suite}` || !new RegExp(`^http://${host}$`).test(env.S3_ENDPOINT ?? ''))
    throw new Error(`Use local disposable bucket diu-${suite}`)
  return db
}
