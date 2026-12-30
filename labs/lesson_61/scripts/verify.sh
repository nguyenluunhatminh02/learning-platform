#!/usr/bin/env bash
# scripts/verify.sh — Lesson 61 lab: chạy unit + pact + playwright, in PASS/FAIL
# Usage: bash scripts/verify.sh   (hoặc npm run verify)
set -uo pipefail

LAB_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$LAB_DIR"

PASS=0
FAIL=0
RESULTS=()

run_step() {
  local name="$1"
  shift
  echo ""
  echo "=== ${name} ==="
  if "$@"; then
    RESULTS+=("PASS  ${name}")
    PASS=$((PASS + 1))
  else
    RESULTS+=("FAIL  ${name}")
    FAIL=$((FAIL + 1))
  fi
}

# 0) node_modules?
if [[ ! -d node_modules ]]; then
  echo "Installing dependencies (npm install)..."
  npm install --no-fund --no-audit || { echo "FAIL  npm install"; exit 1; }
fi

# 1) Unit tests
run_step "unit (node --test tests/unit)" npm run test:unit

# 2) Pact consumer tests
run_step "pact consumer (node --test tests/pact)" npm run test:pact

# 3) Playwright E2E (webServer trong config tự start app)
if npx playwright --version >/dev/null 2>&1; then
  npx playwright install chromium >/dev/null 2>&1 || true
  run_step "playwright e2e" npx playwright test
else
  RESULTS+=("SKIP  playwright e2e (chưa cài @playwright/test)")
fi

echo ""
echo "========== VERIFY SUMMARY =========="
for line in "${RESULTS[@]}"; do
  echo "  $line"
done
echo "------------------------------------"
echo "  PASS: ${PASS}   FAIL: ${FAIL}"
echo "===================================="

if [[ "$FAIL" -gt 0 ]]; then
  echo "RESULT: FAIL"
  exit 1
fi
echo "RESULT: PASS"
exit 0
