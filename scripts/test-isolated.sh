#!/usr/bin/env bash
# The whole gate on invented data only: throwaway databases, no keys, no .env file, Python tests without network.
#   bash scripts/test-isolated.sh                 every part
#   bash scripts/test-isolated.sh server ledger   only these parts
# Parts: server-static server ledger client-static client-tests client-build ner face documents
# Needs Docker, `bun install --frozen-lockfile` in server, client and ledger-service, and the service images
# (crimenet/ner, crimenet/face, crimenet/documents). TEST_LOG_DIR changes where the logs go. DOCUMENTS_IMAGE names another
# document image, to test new requirements without replacing the one a running stack uses.
# What this does not do: outgoing calls are refused only where the caller honours HTTPS_PROXY (fetch in Bun).
# A driver that opens its own socket is not stopped on the host. The Python containers have no network at all.
set -u
cd "$(dirname "$0")/.." || exit 1
root="$(pwd -W 2>/dev/null || pwd)"
logs="${TEST_LOG_DIR:-$(mktemp -d)}"
mkdir -p "$logs"
results="$logs/results.tsv"
documents_image="${DOCUMENTS_IMAGE:-crimenet/documents:local}"
: > "$results"
all="server-static server ledger client-static client-tests client-build ner face documents"
parts=" ${*:-$all} "
for part in $parts; do
  case " $all " in
    *" $part "*) ;;
    *) echo "Unknown part: $part"; exit 1 ;;
  esac
done
wants() { [[ "$parts" == *" $1 "* ]]; }

. scripts/clean-env.sh

# step <name> <folder> <command...>: runs it, keeps its output in a log and notes the exit code.
step() {
  local name="$1" folder="$2" started code
  shift 2
  started=$(date +%s)
  (cd "$folder" && "$@") > "$logs/$name.log" 2>&1
  code=$?
  printf '%s\t%s\t%ss\n' "$name" "$code" "$(($(date +%s) - started))" >> "$results"
  return "$code"
}

databases=()
if wants server; then
  FIXTURE_PASSWORD="$(od -An -N16 -tx1 /dev/urandom | tr -d ' \n')"
  export FIXTURE_PASSWORD
  compose() { docker compose -f docker-compose.test.yml "$@"; }
  trap 'compose down > /dev/null 2>&1' EXIT
  if ! compose up -d --force-recreate --wait > "$logs/databases.log" 2>&1; then
    echo "The throwaway databases did not start, see $logs/databases.log"
    exit 1
  fi
  postgres="postgresql://fixture:$FIXTURE_PASSWORD@$(compose port postgres 5432)/fixture"
  databases=(
    DATABASE_URL="$postgres" PGVECTOR_TEST_URL="$postgres"
    NEO4J_URI="bolt://$(compose port neo4j 7687)" NEO4J_USER=neo4j NEO4J_PASSWORD="$FIXTURE_PASSWORD"
  )
fi

server_static() {
  step server-typecheck server clean bun run typecheck
  step server-size server clean bun run check:size
}

# One after the other: both runs open the same port for their stand-in virus scanner.
server_tests() {
  step server-migrate server clean "${databases[@]}" bun run db:migrate:deploy || return
  step server-tests-plain server clean "${databases[@]}" bun test --isolate
  step server-tests server clean "${databases[@]}" bun run test
}

ledger() {
  step ledger-typecheck ledger-service clean bun x tsc --noEmit
  step ledger-tests ledger-service clean bun test
}

client_static() {
  step client-typecheck client clean bun run typecheck
  step client-lint client clean bun run lint
}

# python_tests <name> <folder> <image>: this checkout's code in the service's own image, without any network.
python_tests() {
  step "$1-tests" . env MSYS_NO_PATHCONV=1 docker run --rm --network none \
    -v "$root/$2:/work:ro" -v "$root/scripts/pytest-in-image.sh:/pytest-in-image.sh:ro" \
    -v crimenet-fixtures_pytest:/extra:ro -e HF_HUB_OFFLINE=1 -e PYTHONDONTWRITEBYTECODE=1 \
    --entrypoint sh "$3" /pytest-in-image.sh
}

if wants face || wants documents; then
  # These two images have no pytest. Fetched once into a volume of its own; no project file is mounted here.
  MSYS_NO_PATHCONV=1 docker run --rm --user 0 -v crimenet-fixtures_pytest:/extra --entrypoint sh "$documents_image" -c \
    'test -d /extra/pytest || pip install -q --no-deps --target /extra pytest==8.4.2 iniconfig==2.1.0 pluggy==1.6.0 packaging==25.0 pygments==2.19.2 httpx==0.27.2 httpcore==1.0.9 h11==0.16.0 certifi==2025.8.3 idna==3.10 anyio==4.11.0 sniffio==1.3.1' \
    > "$logs/pytest-setup.log" 2>&1 || { echo "pytest could not be fetched, see $logs/pytest-setup.log"; exit 1; }
fi

# Two rounds. Some server and browser tests allow only a few seconds, and running everything at once made
# them fail on a busy computer although nothing was wrong.
if wants server-static; then server_static & fi
if wants ledger; then ledger & fi
if wants client-static; then client_static & fi
if wants ner; then python_tests ner ner-service crimenet/ner:local & fi
if wants face; then python_tests face face-recognition-service crimenet/face:local & fi
if wants documents; then python_tests documents document-analysis-service "$documents_image" & fi
wait
if wants server; then server_tests & fi
if wants client-tests; then step client-tests client clean bun x vitest run & fi
wait
# Last and alone: it writes the generated types that the client's typecheck reads.
if wants client-build; then step client-build client clean bun run build; fi

echo
sort "$results"
echo "Logs: $logs"
if grep -qvP '\t0\t' "$results"; then
  echo "SOME PARTS FAILED."
  exit 1
fi
echo "All chosen parts passed."
