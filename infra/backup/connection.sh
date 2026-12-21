# Source in a subshell. libpq credentials must never appear in ps output.
pg_target() {
  local url=$1
  if [[ ! $url =~ ^postgres(ql)?://([a-zA-Z0-9._-]+):([a-zA-Z0-9._~-]+)@([a-zA-Z0-9.-]+):([0-9]+)/([a-zA-Z0-9_]+)(\?sslmode=verify-full)?$ ]]; then
    echo "Expected explicit user, URL-safe password, host, port and database" >&2
    return 1
  fi
  export PGUSER=${BASH_REMATCH[2]} PGPASSWORD=${BASH_REMATCH[3]} PGHOST=${BASH_REMATCH[4]} PGPORT=${BASH_REMATCH[5]} PGDATABASE=${BASH_REMATCH[6]}
  unset PGSERVICE PGHOSTADDR
  export PGSSLMODE=verify-full
  if [[ $PGHOST == 127.0.0.1 ]]; then PGSSLMODE=disable; fi
}
scratch() {
  pg_target "${VERIFY_DATABASE_URL:?}"
  [[ $PGHOST == 127.0.0.1 && $PGDATABASE == diu_restore && ${DATABASE_DIRECT_URL:-} != */diu_restore* ]] ||
    { echo "Restore requires an isolated loopback diu_restore database" >&2; exit 1; }
}
