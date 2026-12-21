#!/bin/bash
# Also sourced by run-native.sh with a system-only PATH.
die() { echo "$*" >&2; exit 1; }
trusted_path() {
  local path=$1 part current='' owner mode gid members
  local -a parts
  [[ $path =~ ^/[a-zA-Z0-9._/-]+$ && $path != */ && $path != *//* ]] || die "Invalid absolute path: $path"
  IFS=/ read -ra parts <<<"$path"
  for part in "${parts[@]:1}"; do
    current+=/$part
    [[ $part != . && $part != .. && ! -L $current ]] || die "Unsafe path component: $current"
    [[ -e $current ]] || continue
    read -r owner mode gid < <(stat -c '%u %a %g' "$current")
    [[ $owner == 0 || $owner == "$EUID" ]] || die "Untrusted owner: $current"
    # Sticky /tmp protects entries owned by this account. The existing runner
    # uses a group-writable /tmp/opencode with a single-user primary group.
    [[ $current == /tmp && $owner == 0 && $mode == 1777 ]] && continue
    (( (8#$mode & 002) == 0 )) || die "World writable: $current"
    if (( 8#$mode & 020 )); then
      [[ $owner == "$EUID" && $gid == "$(id -g)" ]] || die "Shared group: $current"
      members=$(getent group "$gid")
      [[ -z ${members##*:} ]] && getent passwd | awk -F: -v g="$gid" -v u="$EUID" \
        '$4==g && $3!=u {bad=1} $4==g && $3==u {own=1} END{exit bad || !own}' ||
        die "Shared group: $current"
    fi
  done
}
if [[ ${BASH_SOURCE[0]} != "$0" ]]; then return; fi

set -euo pipefail
umask 077
export LC_ALL=C PATH=/usr/bin:/bin
source /etc/os-release
[[ $EUID != 0 && $ID == ubuntu && $VERSION_ID == 24.04 && $(uname -m) == x86_64 ]] ||
  die 'Requires non-root Ubuntu 24.04 x86_64'
for tool in curl dpkg-deb tar gcc make sha256sum; do
  command -v "$tool" >/dev/null || die "Missing $tool"
done
lock=$(realpath "$(dirname "$0")/../deploy/native/archives.lock")
dest=${DIU_NATIVE_PREFIX:-/tmp/opencode/diu-native}
trusted_path "$dest"
parent=$(dirname "$dest")
if [[ ! -d $parent ]]; then mkdir -m 700 "$parent"; fi
[[ -O $parent && ! -L $parent && $(stat -c %a "$parent") == 700 ]] || die "Need private mode-700 parent: $parent"
[[ ! -e $dest && ! -L $dest ]] || die "Refusing to overwrite $dest"
work=$(mktemp -d "$parent/.provision.XXXXXXXX")
trap 'rm -rf -- "$work"' EXIT
cd "$work"
mkdir image image/bin src
while read -r hash file url; do
  [[ $hash && $hash != \#* ]] || continue
  curl -q --proto '=https' --retry 3 -fsSL "$url" -o "$file"
  echo "$hash  $file" | sha256sum --strict -c -
done < "$lock"

for deb in *.deb; do dpkg-deb -x "$deb" image/pg; done
tar xzf k6-v1.tgz -C image/bin --strip-components=1 k6-v1.3.0-linux-amd64/k6
tar xzf mailpit.tar.gz -C image/bin mailpit
tar xzf versitygw.tar.gz -C image/bin --strip-components=1 versitygw_v1.11.0_Linux_x86_64/versitygw
tar xzf valkey.tar.gz -C src --strip-components=1
# Commit timestamp and normalized debug paths avoid embedding host/time and the temporary directory.
SOURCE_DATE_EPOCH=1796779107 GIT_CEILING_DIRECTORIES="$work" \
  make -C src/src -j3 MALLOC=libc OPTIMIZATION=-O2 CFLAGS="-ffile-prefix-map=$work/src=/valkey" \
    valkey-server valkey-cli >build.log 2>&1 || { tail -60 build.log >&2; exit 1; }
install -m 700 src/src/valkey-{server,cli} image/bin/

cd image
ln -s ../pg/usr/bin/age bin/age
ln -s ../pg/usr/bin/age-keygen bin/age-keygen
ln -s ../pg/usr/lib/postgresql/17/bin/postgres bin/postgres
for cmd in initdb pg_ctl pg_dump pg_restore createdb psql pg_isready; do
  cat >"bin/$cmd" <<EOF
#!/bin/sh
export LD_LIBRARY_PATH="$dest/pg/usr/lib/x86_64-linux-gnu\${LD_LIBRARY_PATH:+:\$LD_LIBRARY_PATH}"
exec $dest/pg/usr/lib/postgresql/17/bin/$cmd "\$@"
EOF
  chmod 700 "bin/$cmd"
done
export LD_LIBRARY_PATH="$PWD/pg/usr/lib/x86_64-linux-gnu"
bin/postgres --version | grep -F ' 17.12'
pg/usr/lib/postgresql/17/bin/psql --version
bin/valkey-server --version | grep -F '8.1.13'
bin/valkey-cli --version
bin/mailpit version
bin/versitygw --version
bin/k6 version
bin/age --version
find -L bin pg -type f -print0 | sort -z | xargs -0 sha256sum >installed.sha256
sha256sum --quiet --strict -c installed.sha256
cd ..
mv -Tn image "$dest"
[[ ! -d image ]] || die "Refusing to overwrite $dest"
echo "Verified $dest/installed.sha256"
