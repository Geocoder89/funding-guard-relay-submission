#!/usr/bin/env bash
set -euo pipefail
umask 077
repo=$(cd "$(dirname "$0")/../../.." && pwd)
scratch=$(mktemp -d)
test_socket_pid=
cleanup() {
  if [[ -n $test_socket_pid ]]; then kill "$test_socket_pid" 2>/dev/null || true; fi
  # The directory is a one-run fixture created above.
  rm -rf -- "$scratch"
}
trap cleanup EXIT
state=$scratch/state
root=$scratch/root
actions=$scratch/actions
mkdir -p "$state" "$root/bin" "$root/broker/apps/api/scripts/hosted"
export state root actions scratch
export PATH="$scratch/bin:$PATH"
mkdir "$scratch/bin"

patch() {
  sed -e "s|/opt/funding-guard|$root|g" -e "s|/etc/funding-guard|$state|g" \
    -e "s|/run/funding-guard-live-credentials/session.json|$scratch/credential.json|g" \
    -e "s|/run/funding-guard-broker/inference.sock|$scratch/inference.sock|g" \
    -e "s|/run/lock/funding-guard-live-window.lock|$scratch/activation.lock|g" \
    -e 's|/usr/bin/node|operator-probe|g' -e 's|$EUID == 0 && ||g' "$1"
}
patch "$repo/deploy/production/bin/activate-live-window" > "$scratch/activate"
patch "$repo/deploy/production/bin/live-window" > "$scratch/tick"
printf 'test operator bytes\n' > "$root/broker/apps/api/scripts/hosted/production-control.js"
shasum -a 256 "$root/broker/apps/api/scripts/hosted/production-control.js" | cut -d' ' -f1 > "$root/broker-control.sha256"
touch "$state/owner.env"
app=sha256:$(printf 'a%.0s' {1..64})
proxy=sha256:$(printf 'b%.0s' {1..64})
printf '%s %s\n' "$app" "$proxy" > "$state/approved-images"
base=000000000000.dkr.ecr.us-east-1.amazonaws.com/funding-guard-offline-test
printf 'FG_APP_IMAGE=%s/app@%s\nFG_PROXY_IMAGE=%s/proxy@%s\n' "$base" "$app" "$base" "$proxy" > "$state/release.env"

cat > "$scratch/bin/stat" <<'SH'
#!/bin/bash
case "$3" in
  */inference.sock) echo 10002:10001:660;;
  */live-risk-approval.json) echo 0:440;;
  */broker-control.sha256|*/owner.env) echo 0:0:600;;
  *) echo 0:600;;
esac
SH
cat > "$scratch/bin/date" <<'SH'
#!/bin/bash
if [[ $2 == +%s ]]; then echo 1000; else echo "$3"; fi
SH
cat > "$scratch/bin/sha256sum" <<'SH'
#!/bin/bash
shasum -a 256 "$@"
SH
cat > "$scratch/bin/flock" <<'SH'
#!/bin/bash
exit 0
SH
cat > "$scratch/bin/install" <<'SH'
#!/bin/bash
: > "$state/live.enabled"
SH
cat > "$scratch/bin/operator-probe" <<'SH'
#!/bin/bash
printf '%s\n' "${!#}" >> "$actions"
[[ ${fail_verify:-0} == 0 ]]
SH
cat > "$scratch/bin/systemctl" <<'SH'
#!/bin/bash
case "$1" in
  show) if [[ $4 == ActiveState ]]; then echo inactive; else echo 0; fi;;
  is-active) [[ ${broker_active:-1} == 1 ]];;
  start)
    printf 'start %s\n' "$2" >> "$actions"
    if [[ $2 == funding-guard-live-credentials.service ]]; then
      [[ ${fail_renew:-0} == 0 ]] || exit 1
      printf '{"Expiration":"1900"}\n' > "$scratch/credential.json"
    elif [[ $2 == funding-guard-live-broker.service ]]; then
      [[ ${fail_start:-0} == 0 ]] || exit 1
      # A fixture socket exists outside the live marker during admission.
      mv "$scratch/socket.fixture" "$scratch/inference.sock"
    fi;;
  *) exit 1;;
esac
SH
cat > "$root/bin/release" <<'SH'
#!/bin/bash
printf 'release %s\n' "$1" >> "$actions"
SH
cat > "$root/bin/contain-live" <<'SH'
#!/bin/bash
printf '%s\n' 'contain' >> "$actions"
for file in "$state/live.enabled" "$scratch/credential.json"; do
  if [[ -e $file ]]; then unlink "$file"; fi
done
SH
chmod 0755 "$scratch/bin/"* "$root/bin/"*
node -e 'require("node:net").createServer().listen(process.argv[1])' "$scratch/socket.fixture" &
test_socket_pid=$!
for i in {1..15}; do [[ -S $scratch/socket.fixture ]] && break; sleep 1; done

printf '{"expiresAt":"1600","window":{"kind":"RELAY"}}\n' > "$state/live-risk-approval.json"
bash "$scratch/activate" "$app" "$proxy"
[[ $(cat "$actions") == $'release check-start\nverify-live-window\nstart funding-guard-live-credentials.service\nstart funding-guard-live-broker.service\nverify-live-window\nrelease live-reload\nstart funding-guard-live-window.timer\nverify-live-window' ]]
printf 'PASS approved startup reaches broker, guarded reload and timer in order\n'

: > "$actions"
printf '{"Expiration":"1250"}\n' > "$scratch/credential.json"
bash "$scratch/tick"
grep -Fxq 'start funding-guard-live-credentials.service' "$actions"
grep -Fq '1900' "$scratch/credential.json"
printf 'PASS an eligible Relay window renews a near-expiry credential\n'

: > "$actions"
printf '{"expiresAt":"1600","window":{"kind":"OWNER"}}\n' > "$state/live-risk-approval.json"
bash "$scratch/tick"
! grep -q '^start ' "$actions"
printf 'PASS owner window leaves renewal manual\n'

: > "$actions"
printf '{"expiresAt":"1000","window":{"kind":"RELAY"}}\n' > "$state/live-risk-approval.json"
bash "$scratch/tick"
grep -Fxq 'contain' "$actions"
[[ ! -e $state/live.enabled && ! -e $scratch/credential.json ]]
! grep -q '^start ' "$actions"
printf 'PASS expiry runs containment without obtaining a session\n'

: > "$actions"
: > "$state/live.enabled"
printf '{"expiresAt":"1600","window":{"kind":"RELAY"}}\n' > "$state/live-risk-approval.json"
printf '{"Expiration":"1250"}\n' > "$scratch/credential.json"
fail_renew=1 bash "$scratch/tick"
grep -Fxq 'contain' "$actions"
[[ ! -e $state/live.enabled && ! -e $scratch/credential.json ]]
printf 'PASS reviewer credential renewal failure triggers containment\n'

: > "$actions"
: > "$state/live.enabled"
printf '{"Expiration":"1250"}\n' > "$scratch/credential.json"
fail_verify=1 bash "$scratch/tick"
grep -Fxq 'contain' "$actions"
! grep -q '^start ' "$actions"
printf 'PASS a refused database/witness check prevents renewal and triggers containment\n'

: > "$actions"
: > "$state/live.enabled"
printf '{"Expiration":"1000"}\n' > "$scratch/credential.json"
bash "$scratch/tick"
grep -Fxq 'contain' "$actions"
! grep -q '^start ' "$actions"
printf 'PASS expired credentials are retired through containment\n'

: > "$actions"
unlink "$scratch/inference.sock"
if fail_start=1 bash "$scratch/activate" "$app" "$proxy"; then exit 1; fi
grep -Fxq 'contain' "$actions"
! grep -Fq 'release live-reload' "$actions"
[[ ! -e $state/live.enabled && ! -e $scratch/credential.json ]]
printf 'PASS startup failure triggers containment before live reload\n'
