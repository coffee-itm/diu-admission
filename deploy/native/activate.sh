#!/bin/bash
# Atomically activate a migrated release, verify API + worker readiness, and restore the prior release on failure.
set -euo pipefail
umask 077
export PATH=/usr/local/bin:/usr/bin:/bin
if (( EUID == 0 )); then
  [[ $0 == /usr/local/lib/diu-deploy/activate.sh ]] || exit 1
fi
source "$(dirname "$0")/common.sh"

sha=${1:-}
valid_sha "$sha" || die 'usage: deploy/native/activate.sh <sha>'

root=${DIU_ROOT:-/opt/diu}
if [[ $root == /opt/diu && $EUID != 0 ]]; then die 'Run as root'; fi
[[ -d $root && ! -L $root ]] || die "Missing deployment root: $root"
check_path_chain "$root"

release_root=${RELEASE_ROOT:-$root/releases}
markers=${DIU_MARKERS:-$root/markers}
lock_dir=${DIU_LOCK_DIR:-/run/diu}
current=${DIU_CURRENT:-$root/current}
previous=${DIU_PREVIOUS:-$root/previous}
runtime_env=${DIU_RUNTIME_ENV:-/etc/diu/runtime.env}
systemctl=${DIU_SYSTEMCTL:-/usr/bin/systemctl}
curl=${DIU_CURL:-/usr/bin/curl}
valkey_cli=${DIU_VALKEY_CLI:-}
if [[ -z $valkey_cli ]]; then
  for candidate in /usr/bin/valkey-cli /usr/local/bin/valkey-cli; do
    if [[ -x $candidate ]]; then valkey_cli=$candidate; break; fi
  done
  [[ -n $valkey_cli ]] || valkey_cli=$(command -v valkey-cli || true)
fi
ready_timeout=${DIU_READY_TIMEOUT:-60}
[[ $ready_timeout =~ ^[0-9]+$ ]] && (( ready_timeout >= 1 && ready_timeout <= 600 )) ||
  die 'DIU_READY_TIMEOUT must be 1..600 seconds'

validate_tool systemctl "$systemctl"
validate_tool curl "$curl"
validate_tool valkey-cli "$valkey_cli"
require_abs_path "$current"
require_abs_path "$previous"
check_path_chain "$(dirname "$current")"
check_path_chain "$(dirname "$previous")"
check_path_chain "$(dirname "$runtime_env")"
assert_regular_file "$runtime_env"
read -r env_owner env_mode < <(stat -c '%u %a' "$runtime_env")
[[ $env_owner == "$EUID" || $env_owner == 0 ]] || die "Untrusted runtime environment owner: $runtime_env"
[[ $env_mode == 600 || $env_mode == 400 ]] || die "Runtime environment must be mode 600: $runtime_env"

lock_deploy "$lock_dir"
validate_readiness_config "$runtime_env"
release="$release_root/$sha"
validate_release "$release_root" "$sha"
validate_marker "$markers" "$sha"

old_target=''
if [[ -e $current || -L $current ]]; then
  old_target=$(validate_current_link "$current" "$release_root") || die "Invalid active release link: $current"
  validate_release "$release_root" "$(basename "$old_target")"
  validate_marker "$markers" "$(basename "$old_target")"
fi

restore_old() {
  echo "Activation of $sha failed; restoring ${old_target:-no active release}" >&2
  stop_services "$systemctl" || true
  if [[ -n $old_target ]]; then
    atomic_symlink "$old_target" "$current"
    if start_and_wait "$systemctl" "$curl" "$valkey_cli" "$runtime_env" "$ready_timeout"; then
      echo "Restored $(basename "$old_target")" >&2
    else
      echo "Restore of $(basename "$old_target") did not become ready" >&2
    fi
  else
    rm -f -- "$current"
  fi
}

stop_services "$systemctl"
atomic_symlink "$release" "$current"
if ! start_and_wait "$systemctl" "$curl" "$valkey_cli" "$runtime_env" "$ready_timeout"; then
  restore_old
  exit 1
fi

if [[ -n $old_target && $old_target != "$release" ]]; then
  atomic_symlink "$old_target" "$previous"
fi
echo "Activated $sha"
