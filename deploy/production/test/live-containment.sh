#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/../bin/contain-live"

# Mock the independent host and ledger boundaries. No credentials, network or real services.
remove_enable_marker() {
  [[ $fault != marker ]] || return 1
  marker_open=false
}

suspend_and_verify() {
  if [[ $fault != witness ]]; then witness_suspended=true; fi
  if [[ $fault != database ]]; then database_suspended=true; fi
  [[ $witness_suspended == true && $database_suspended == true ]]
}

systemctl() {
  local option=$3 unit=$5 running=$broker_running
  if [[ $unit == "$credentials" ]]; then running=$credential_running; fi
  case "$option" in
    ControlGroup) [[ $fault != capture ]] || return 1 ;;
    ActiveState)
      if [[ $running == true ]]; then
        printf 'active\n'
      else
        printf 'failed\n'
      fi
      ;;
    MainPID) if [[ $running == true ]]; then printf '123\n'; else printf '0\n'; fi ;;
    ControlPID) printf '0\n' ;;
    *) return 1 ;;
  esac
}

stop_unit() {
  if [[ $1 == "$live" ]]; then
    broker_stop_called=true
    [[ $fault != broker_stop ]] || return 1
    broker_running=false
  else
    credential_stop_called=true
    [[ $fault != credential_stop ]] || return 1
    credential_running=false
  fi
}

retire_credential() {
  [[ $broker_running == false && $credential_running == false ]] || return 1
  [[ $fault != credential_file ]] || return 1
  credential_retired=true
}

restore_api() {
  api_restore_called=true
  [[ $fault != restore ]]
}

for fault in none marker database witness capture broker_stop credential_stop credential_file restore; do
  marker_open=true; database_suspended=false; witness_suspended=false
  broker_running=true; credential_running=true; credential_retired=false
  broker_stop_called=false; credential_stop_called=false; api_restore_called=false
  code=0
  contain_live fixture-app fixture-proxy >/dev/null 2>&1 || code=$?
  [[ $broker_stop_called == true && $credential_stop_called == true && $api_restore_called == true ]]
  # The owner must see a failure, and at least one independent dispatch gate is closed.
  if [[ $fault == none ]]; then
    [[ $code == 0 && $database_suspended == true && $witness_suspended == true && $credential_retired == true ]]
  else
    [[ $code != 0 ]]
  fi
  [[ $marker_open == false || $database_suspended == true || $witness_suspended == true || $broker_running == false ]]
  case "$fault" in
    capture|broker_stop|credential_stop) [[ $credential_retired == false ]] ;;
  esac
  printf 'PASS containment fixture: %s\n' "$fault"
done
