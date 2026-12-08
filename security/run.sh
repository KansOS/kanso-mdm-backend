#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ ! -f security/.env.sec ]]; then
  echo 'Create security/.env.sec from security/.env.sec.example; use unique test credentials.' >&2; exit 1
fi
set -a; source security/.env.sec; set +a
export POSTGRES_USER POSTGRES_DB
DC=(docker compose --env-file security/.env.sec -p kanso-sec -f security/compose.sec.yml)
mkdir -p security/results

case "${1:-help}" in
  up)
    "${DC[@]}" up -d --build
    "${DC[@]}" --profile tools run --rm migrate
    ;;
  down) "${DC[@]}" down ;;
  reset-test-data)
    [[ "${CONFIRM_SEC_RESET:-}" == 'YES' ]] || { echo 'Set CONFIRM_SEC_RESET=YES to permanently delete isolated test volume'; exit 2; }
    "${DC[@]}" down -v
    ;;
  revocation-latency)
    BASE_URL="http://localhost:${SEC_APP_PORT:-3302}" node security/indicators/revocation-latency.js \
      | tee "security/results/revocation-latency_$(date +%Y%m%d_%H%M%S).log"
    ;;
  brute-force-lockout)
    BASE_URL="http://localhost:${SEC_APP_PORT:-3302}" node security/indicators/brute-force-lockout.js \
      | tee "security/results/brute-force-lockout_$(date +%Y%m%d_%H%M%S).log"
    ;;
  dependency-audit)
    bash security/indicators/dependency-audit.sh \
      | tee "security/results/dependency-audit_$(date +%Y%m%d_%H%M%S).log"
    ;;
  all)
    bash "$0" dependency-audit
    bash "$0" revocation-latency
    bash "$0" brute-force-lockout
    ;;
  *)
    echo 'Usage: bash security/run.sh {up|down|reset-test-data|revocation-latency|brute-force-lockout|dependency-audit|all}'
    ;;
esac
