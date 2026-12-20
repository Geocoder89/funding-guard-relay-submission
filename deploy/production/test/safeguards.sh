#!/usr/bin/env bash
# Run as root in a fresh, network-disabled test container with the production bin directory mounted read-only.
set -euo pipefail
[[ ${FG_OFFLINE_SAFEGUARD_TEST:-} == isolated-container && $EUID == 0 &&
  ! -e /etc/funding-guard && ! -e /srv/funding-guard-data ]]
bin=/opt/funding-guard/bin
data=/srv/funding-guard-data/pgdata
scratch=$(mktemp -d)
install -d /etc/funding-guard /run/lock "$scratch/stubs" /dev/disk/by-id
export TEST_DIR="$scratch"
cat > /etc/funding-guard/deployment.env <<'MANIFEST'
FG_ACCOUNT_ID=000000000000
FG_REGION=us-east-1
FG_DEPLOYMENT_ID=offline-test
FG_DOMAIN=offline.invalid
FG_DEADLINE=2027-01-13T04:18:22Z
MANIFEST
chmod 600 /etc/funding-guard/deployment.env
# Synthetic fixture UUIDs only. The production manifest must come from the real formatted volume.
export EXPECTED_UUID=ca4e7607-29ef-4293-99fb-da11035ddc4e
printf '%s\n' "$EXPECTED_UUID" > /etc/funding-guard/storage.uuid
chmod 600 /etc/funding-guard/storage.uuid
touch "$scratch/test-disk"
ln -s "$scratch/test-disk" /dev/disk/by-id/nvme-Amazon_Elastic_Block_Store_vol032543f6bfdb5a445
app_digest=sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
proxy_digest=sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb
printf '%s %s\n' "$app_digest" "$proxy_digest" > /etc/funding-guard/approved-images
chmod 600 /etc/funding-guard/approved-images

cat > "$scratch/stubs/findmnt" <<'STUB'
#!/usr/bin/env bash
case "$2 $3" in
  '--mountpoint /') printf '259:0\n' ;;
  '--mountpoint /srv/funding-guard-data')
    [[ -n $OBSERVED_MOUNT ]] && printf '%s\n' "$OBSERVED_MOUNT" ;;
  '--target /srv/funding-guard-data/pgdata') printf '%s\n' "$DATA_MOUNT" ;;
  *) exit 2 ;;
esac
STUB
cat > "$scratch/stubs/lsblk" <<'STUB'
#!/usr/bin/env bash
[[ ${*: -1} == "$TEST_DIR/test-disk" ]] || exit 3
printf '259:4 %s disk\n' "$OBSERVED_SERIAL"
STUB
cat > "$scratch/stubs/blkid" <<'STUB'
#!/usr/bin/env bash
[[ ${*: -1} == "$TEST_DIR/test-disk" ]] || exit 3
printf '%s\n' "$OBSERVED_UUID"
STUB
cat > "$scratch/stubs/df" <<'STUB'
#!/usr/bin/env bash
printf 'Filesystem 1024-blocks Used Available Capacity Mounted on\ndata 100 1 99 %s%% /srv/funding-guard-data\nroot 100 1 99 1%% /\n' "$DISK_PERCENT"
STUB
cat > "$scratch/stubs/date" <<'STUB'
#!/usr/bin/env bash
if [[ $* == '-u +%s' ]]; then
  cat "$TEST_DIR/now"
else
  exec /usr/bin/date "$@"
fi
STUB
cat > "$scratch/stubs/docker" <<'STUB'
#!/usr/bin/env bash
printf 'docker %s\n' "$*" >> "$TEST_DIR/actions"
case " $* " in
  *' stop proxy api '*) exit "$COMPOSE_RC" ;;
  *' config --images db '*)
    printf '%s\n' postgres:17.12-alpine@sha256:69bacad2d537e24ac7f3e54cf875c3f0c2e8a985a40db3f63d27ab777748cd67 ;;
  *' image inspect '*) printf 'linux/arm64\n' ;;
  *' up '*)
    if [[ $CROSS_DEADLINE == 1 ]]; then
      printf '%s\n' "$DEADLINE" > "$TEST_DIR/now"
    fi ;;
esac
STUB
cat > "$scratch/stubs/systemctl" <<'STUB'
#!/usr/bin/env bash
printf 'systemctl %s\n' "$*" >> "$TEST_DIR/actions"
case "$*" in
  'stop funding-guard-broker.service') exit "$HOST_BROKER_RC" ;;
  'stop funding-guard-live-broker.service') exit "$LIVE_BROKER_RC" ;;
esac
STUB
chmod +x "$scratch/stubs/"*
export PATH="$scratch/stubs:$PATH"
export OBSERVED_SERIAL=vol032543f6bfdb5a445 OBSERVED_UUID=$EXPECTED_UUID DATA_MOUNT=/srv/funding-guard-data
export OBSERVED_MOUNT= COMPOSE_RC=0 HOST_BROKER_RC=0 LIVE_BROKER_RC=0 CROSS_DEADLINE=0 DISK_PERCENT=1
export DEADLINE=$(/usr/bin/date -u -d '2027-01-13T04:18:22Z' +%s)
printf '%s\n' "$((DEADLINE-1))" > "$scratch/now"

expect() {
  local expected=$1 rc=0
  shift
  "$@" > "$scratch/out" 2> "$scratch/err" || rc=$?
  if [[ $rc != "$expected" ]]; then
    printf 'Expected exit %s, got %s: %s\n' "$expected" "$rc" "$*" >&2
    cat "$scratch/out" "$scratch/err" >&2
    exit 1
  fi
}
reset_actions() { : > "$scratch/actions"; }
pass() { printf 'PASS %s\n' "$*"; }
assert_admission() {
  "$bin/admission" > "$scratch/admission.out" 2>&1
  grep -Fq "\"allow\":$1" /var/lib/funding-guard/admission/admission.json
}
reject_storage() {
  reset_actions
  expect 1 "$bin/release" db-init
  expect 1 "$bin/release" db-start
  expect 1 "$bin/release" activate "$app_digest" "$proxy_digest"
  expect 1 "$bin/release" live-reload
  assert_admission false
  [[ ! -s $scratch/actions ]]
  pass "$1 (no init, startup, or restart commands; admission false)"
}

reject_storage 'Missing mount and missing bind directory'
install -d -m 0700 -o 70 -g 70 "$data"
printf '17\n' > "$data/PG_VERSION"
reject_storage 'Missing mount with a pre-existing root-backed PostgreSQL directory'
export OBSERVED_MOUNT='259:9 /'
reject_storage 'Wrong filesystem at the mountpoint'
export OBSERVED_MOUNT='259:4 /pgdata'
reject_storage 'Approved device mounted through a filesystem subtree'
export OBSERVED_MOUNT='259:4 /' OBSERVED_SERIAL=vol00000000000000000
reject_storage 'Wrong EBS serial'
export OBSERVED_SERIAL=vol032543f6bfdb5a445 OBSERVED_UUID=1586d132-9046-4bab-9eac-396c67ba2b78
reject_storage 'Wrong filesystem UUID on the approved EBS device'
export OBSERVED_UUID=$EXPECTED_UUID
mv "$data" "$scratch/wrong-directory"
ln -s "$scratch/wrong-directory" "$data"
reject_storage 'Symlinked PostgreSQL directory'
unlink "$data"
mv "$scratch/wrong-directory" "$data"
export DATA_MOUNT="$data"
reject_storage 'Different mount layered on the PostgreSQL directory'
export DATA_MOUNT=/srv/funding-guard-data
mv /etc/funding-guard/storage.uuid "$scratch/storage.uuid"
reject_storage 'Unrecorded filesystem UUID'
mv "$scratch/storage.uuid" /etc/funding-guard/storage.uuid
chmod 644 /etc/funding-guard/storage.uuid
reject_storage 'Filesystem identity manifest with unsafe permissions'
chmod 600 /etc/funding-guard/storage.uuid

reset_actions
expect 0 "$bin/release" db-start
grep -q 'up -d --wait --no-build --pull never db$' "$scratch/actions"
assert_admission true
export DISK_PERCENT=80
assert_admission false
export DISK_PERCENT=1
pass 'Correct initialized storage starts private PostgreSQL; readiness preserves high-water refusal'
reset_actions
expect 1 "$bin/release" db-init
[[ ! -s $scratch/actions ]]
unlink "$data/PG_VERSION"
expect 1 "$bin/release" db-start
[[ ! -s $scratch/actions ]]
assert_admission false
expect 0 "$bin/release" db-init
grep -q -- 'run --rm -i --network none --user 70:70.*--entrypoint initdb' "$scratch/actions"
pass 'Valid empty directory initializes through the non-root, isolated path; initialized or partial state cannot be initialized again'
printf '17\n' > "$data/PG_VERSION"
# A start that already passed the first deadline check is fenced if it completes too late.
reset_actions
export CROSS_DEADLINE=1
rm -f /etc/funding-guard/release.env
expect 1 "$bin/release" activate "$app_digest" "$proxy_digest"
grep -q 'up -d --wait --no-build --pull never db api proxy$' "$scratch/actions"
grep -q 'stop proxy api$' "$scratch/actions"
[[ ! -e /etc/funding-guard/release.env ]]
export CROSS_DEADLINE=0
pass 'Rollout crossing the deadline requests shutdown and retains the previous manifest'

expire() {
  local expected=$1 label=$2
  reset_actions
  expect "$expected" "$bin/release" expire
  [[ $(wc -l < "$scratch/actions") == 3 ]]
  grep -q '^docker .*stop proxy api$' "$scratch/actions"
  grep -Fxq 'systemctl stop funding-guard-broker.service' "$scratch/actions"
  grep -Fxq 'systemctl stop funding-guard-live-broker.service' "$scratch/actions"
  for entry in "ingress-api:$COMPOSE_RC" "host-broker:$HOST_BROKER_RC" "live-broker:$LIVE_BROKER_RC"; do
    operation=${entry%:*} rc=${entry#*:}
    if [[ $rc == 0 ]]; then
      grep -Fxq "Funding Guard expiry $operation: success (exit 0)" "$scratch/out"
    else
      grep -Fxq "Funding Guard expiry $operation: failed (exit $rc)" "$scratch/err"
    fi
  done
  pass "$label (all three operations attempted and logged)"
}
printf '%s\n' "$((DEADLINE-1))" > "$scratch/now"
reset_actions
expect 0 "$bin/release" expire
[[ ! -s $scratch/actions && ! -s $scratch/out && ! -s $scratch/err ]]
pass 'One second before expiry: no shutdown'
printf '%s\n' "$DEADLINE" > "$scratch/now"
expire 0 'At expiry, all stops succeed'
printf '%s\n' "$((DEADLINE+1))" > "$scratch/now"
expire 0 'After expiry, all stops succeed'
export COMPOSE_RC=37
expire 1 'Compose exits 37'
export COMPOSE_RC=0 HOST_BROKER_RC=42
expire 1 'First broker stop fails'
export HOST_BROKER_RC=0 LIVE_BROKER_RC=43
expire 1 'Second broker stop fails'
export COMPOSE_RC=37 HOST_BROKER_RC=42
expire 1 'Multiple stops fail'
export COMPOSE_RC=0 HOST_BROKER_RC=0 LIVE_BROKER_RC=0
expire 0 'Repeated expiry reruns the idempotent stop operations'
reset_actions
expect 1 "$bin/release" check-deadline
expect 1 "$bin/release" check-start
expect 1 "$bin/release" db-init
expect 1 "$bin/release" db-start
expect 1 "$bin/release" activate "$app_digest" "$proxy_digest"
expect 1 "$bin/release" live-reload
assert_admission false
[[ ! -s $scratch/actions ]]
pass 'Expired deadline blocks all supported normal start/restart entry points and publishes denial'
