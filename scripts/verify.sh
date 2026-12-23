#!/usr/bin/env bash
# The whole gate. Every step runs, every failure is listed, and any failure fails the script.
# Install dependencies first (`bun install` in server, client and ledger-service; `pip install -r
# requirements.txt pytest "httpx<0.28"` per Python service, in ner-service also `pip install --no-deps -r
# requirements-no-deps.txt`; the document service also needs qpdf and Tesseract with the eng, hin, guj and mar
# languages). SKIP_PYTHON=1 leaves the Python tests out and says so.
set -u
cd "$(dirname "$0")/.."

failed=()
step() {
  local name="$1" dir="$2"
  shift 2
  echo
  echo "=== $name"
  if ! (cd "$dir" && "$@"); then
    failed+=("$name")
  fi
}

step "server: generate database client" server bun x prisma generate
step "server: typecheck" server bun run typecheck
step "server: file size" server bun run check:size
step "server: tests" server bun run test
step "ledger: typecheck" ledger-service bun x tsc --noEmit
step "ledger: tests" ledger-service bun test
step "client: typecheck" client bun run typecheck
step "client: lint" client bun run lint
step "client: tests" client bun x vitest run
step "client: build" client bun run build

if [ "${SKIP_PYTHON:-0}" = "1" ]; then
  echo
  echo "=== Python tests SKIPPED (SKIP_PYTHON=1)"
else
  for service in ner-service face-recognition-service document-analysis-service; do
    step "$service: tests" "$service" python -m pytest -q
  done
fi

echo
if [ "${#failed[@]}" -gt 0 ]; then
  echo "FAILED:"
  printf '  %s\n' "${failed[@]}"
  exit 1
fi
echo "All checks passed."
