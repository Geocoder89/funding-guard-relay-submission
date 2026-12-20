#!/usr/bin/env bash
# Run in a fresh network-disabled test container. No public certificate is requested.
set -euo pipefail
[[ ${FG_OFFLINE_CERTIFICATE_TEST:-} == isolated-container && $EUID == 0 &&
  ! -e /etc/funding-guard && ! -e /etc/letsencrypt ]]
umask 077
scratch=$(mktemp -d)
export FIXTURE_DIR="$scratch"
etc=/etc/funding-guard
lineage=/etc/letsencrypt/live/offline.invalid
tls=$etc/proxy/tls
install -d "$etc" "$lineage" "$scratch/stubs" /run/lock
printf 'FG_DOMAIN=offline.invalid\nFG_DEPLOYMENT_ID=offline-test\n' > "$etc/deployment.env"
touch "$etc/release.env"
cat > "$scratch/stubs/docker" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$FIXTURE_DIR/actions"
case "$1" in
  ps)
    if (( INSPECT_RC )); then exit "$INSPECT_RC"; fi
    if [[ $PROXY_STATE != inactive ]]; then printf '0123456789ab\n'; fi
    ;;
  inspect) printf '%s\n' "$PROXY_STATE" ;;
  compose) exit "$RELOAD_RC" ;;
  *) exit 90 ;;
esac
STUB
chmod 0755 "$scratch/stubs/docker"
export PATH="$scratch/stubs:$PATH" PROXY_STATE=inactive INSPECT_RC=0 RELOAD_RC=0
for name in first second third; do
  openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -days 3 -subj /CN=offline.invalid \
    -addext subjectAltName=DNS:offline.invalid -keyout "$scratch/$name.key" -out "$scratch/$name.pem" 2>/dev/null
done

run_case() {
  local label=$1 expected=$2 certificate=$3 key=$4 rc=0
  cp "$scratch/$certificate.pem" "$lineage/fullchain.pem"
  cp "$scratch/$key.key" "$lineage/privkey.pem"
  : > "$scratch/actions"
  /install-certificate > "$scratch/out" 2> "$scratch/err" || rc=$?
  if [[ $rc != "$expected" ]]; then
    printf 'FAIL %s: expected %s, got %s\n' "$label" "$expected" "$rc" >&2
    cat "$scratch/out" "$scratch/err" >&2
    exit 1
  fi
  printf 'PASS %s\n' "$label"
}

run_case 'Stages with release manifest present and inactive proxy' 0 first first
grep -qx 'ps --filter label=com.docker.compose.project=funding-guard-offline-test --filter label=com.docker.compose.service=proxy --format {{.ID}}' "$scratch/actions"
[[ $(wc -l < "$scratch/actions") == 1 ]]
first=$(readlink "$tls/current")
cmp "$tls/current/fullchain.pem" "$scratch/first.pem"
[[ $(stat -Lc '%u:%g:%a' "$tls/current") == 101:101:700 ]]
[[ $(stat -c '%u:%g:%a' "$tls/current/privkey.pem") == 101:101:400 ]]
[[ $(stat -c '%u:%g:%a' "$tls/current/fullchain.pem") == 0:0:444 ]]

export PROXY_STATE=running
run_case 'Replaces certificate and reloads an active proxy' 0 second second
second=$(readlink "$tls/current")
[[ $second != "$first" ]]
cmp "$tls/current/fullchain.pem" "$scratch/second.pem"
grep -q 'exec -T proxy nginx -s reload$' "$scratch/actions"

export RELOAD_RC=37
run_case 'Failed reload returns failure and restores prior link' 1 third third
[[ $(readlink "$tls/current") == "$second" ]]
grep -q 'Restored the previous current certificate' "$scratch/err"
[[ $(find "$tls" -mindepth 1 -maxdepth 1 -type d | wc -l) == 3 ]]

export RELOAD_RC=0 INSPECT_RC=42
run_case 'Runtime query failure is surfaced without publishing or reloading' 42 third third
[[ $(readlink "$tls/current") == "$second" && $(wc -l < "$scratch/actions") == 1 ]]
[[ $(find "$tls" -mindepth 1 -maxdepth 1 -type d | wc -l) == 3 ]]

export PROXY_STATE=paused INSPECT_RC=0
run_case 'Unexpected proxy runtime status refuses publication' 1 third third
[[ $(readlink "$tls/current") == "$second" && $(wc -l < "$scratch/actions") == 2 ]]

run_case 'Mismatched private key refuses before runtime inspection' 1 third second
[[ $(readlink "$tls/current") == "$second" && ! -s $scratch/actions ]]
