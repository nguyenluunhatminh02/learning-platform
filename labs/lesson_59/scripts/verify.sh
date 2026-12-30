#!/usr/bin/env bash
# verify.sh — Lesson 59 lab verification
# Usage:
#   bash scripts/verify.sh           # full: proto lint + java build + node install/test
#   bash scripts/verify.sh proto     # chỉ lint .proto
#   bash scripts/verify.sh java      # chỉ build Java (generateProto + compileJava)
#   bash scripts/verify.sh node      # chỉ install + test Node
#
# Exit code 0 = PASS, non-zero = FAIL.

set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PROTO_DIR="$ROOT/proto"
JAVA_DIR="$ROOT/java"
NODE_DIR="$ROOT/node"

PASS=0
FAIL=0

pass() { PASS=$((PASS+1)); echo "PASS  $1"; }
fail() { FAIL=$((FAIL+1)); echo "FAIL  $1 :: $2"; }

# ---------- 1. Proto lint ----------
lint_proto() {
  echo "=== [1/3] Proto lint ==="
  local files=("$PROTO_DIR"/*.proto)
  if [ ! -e "${files[0]}" ]; then
    fail "proto-files" "no .proto files in $PROTO_DIR"
    return
  fi

  # Ưu tiên: protoc thật (nếu đã cài trong PATH)
  if command -v protoc >/dev/null 2>&1; then
    local protoc_dir err rc
    protoc_dir="$(cd "$(dirname "$(command -v protoc)")/.." && pwd)"
    if [ -d "$protoc_dir/include" ]; then
      err=$(protoc -I"$PROTO_DIR" -I"$protoc_dir/include" --descriptor_set_out=/dev/null "${files[@]}" 2>&1)
    else
      err=$(protoc -I"$PROTO_DIR" --descriptor_set_out=/dev/null "${files[@]}" 2>&1)
    fi
    rc=$?
    if [ "$rc" -eq 0 ]; then
      pass "protoc-lint (${#files[@]} files)"
    else
      fail "protoc-lint" "$err"
    fi
    return
  fi

  # Fallback khi chưa cài protoc: kiểm tra cấu trúc cơ bản
  local ok=1 f base open close
  for f in "${files[@]}"; do
    [ -f "$f" ] || continue
    base="$(basename "$f")"
    grep -qE '^syntax[[:space:]]*=[[:space:]]*"proto3"' "$f" \
      || { fail "proto-syntax $base" 'missing syntax = "proto3";'; ok=0; }
    grep -qE '^package[[:space:]]+' "$f" \
      || { fail "proto-package $base" "missing package declaration"; ok=0; }
    grep -qE '^service[[:space:]]+' "$f" \
      || { fail "proto-service $base" "no service declaration"; ok=0; }
    grep -qE '^message[[:space:]]+' "$f" \
      || { fail "proto-message $base" "no message declaration"; ok=0; }
    open=$(grep -o '{' "$f" | wc -l | tr -d ' ')
    close=$(grep -o '}' "$f" | wc -l | tr -d ' ')
    if [ "$open" != "$close" ]; then
      fail "proto-braces $base" "unbalanced braces ($open open vs $close close)"
      ok=0
    fi
    if ! grep -qE '^[[:space:]]*rpc[[:space:]]+' "$f"; then
      fail "proto-rpc $base" "service has no rpc method"
      ok=0
    fi
  done
  if [ "$ok" -eq 1 ]; then
    pass "proto-lint-fallback (protoc chưa cài — cài protoc để lint thật)"
  fi
}

# ---------- 2. Java build ----------
build_java() {
  echo "=== [2/3] Java build ==="
  local cmd=""
  if [ -x "$JAVA_DIR/gradlew" ]; then
    cmd="$JAVA_DIR/gradlew"
  elif command -v gradle >/dev/null 2>&1; then
    cmd="gradle"
  else
    fail "java-toolchain" "gradle not found. Chạy: cd java && gradle wrapper --gradle-version 8.7"
    return
  fi
  if (cd "$JAVA_DIR" && "$cmd" generateProto --no-daemon -q); then
    pass "java-generateProto"
  else
    fail "java-generateProto" "protoc codegen failed (xem log phía trên)"
    return
  fi
  if (cd "$JAVA_DIR" && "$cmd" compileJava --no-daemon -q); then
    pass "java-compileJava"
  else
    fail "java-compileJava" "javac failed — check TODO stubs in src/main/java"
  fi
}

# ---------- 3. Node install + test ----------
test_node() {
  echo "=== [3/3] Node install + test ==="
  if ! command -v node >/dev/null 2>&1; then
    fail "node-toolchain" "node not found"
    return
  fi
  if ! (cd "$NODE_DIR" && npm install --silent); then
    fail "node-install" "npm install failed"
    return
  fi
  pass "node-install"

  local f base
  for f in "$NODE_DIR"/*.js; do
    [ -f "$f" ] || continue
    base="$(basename "$f")"
    if node --check "$f"; then
      pass "node-syntax $base"
    else
      fail "node-syntax $base" "syntax error"
    fi
  done

  if (cd "$NODE_DIR" && npm test); then
    pass "node-test"
  else
    fail "node-test" "tests failed"
  fi
}

# ---------- Dispatch ----------
MODE="${1:-all}"
case "$MODE" in
  proto) lint_proto ;;
  java)  build_java ;;
  node)  test_node ;;
  all)
    lint_proto
    build_java
    test_node
    ;;
  *) echo "Unknown mode: $MODE (use: all|proto|java|node)"; exit 2 ;;
esac

echo
echo "==============================="
echo "PASS: $PASS   FAIL: $FAIL"
echo "==============================="
if [ "$FAIL" -eq 0 ]; then
  echo "RESULT: PASS"
  exit 0
fi
echo "RESULT: FAIL"
exit 1
