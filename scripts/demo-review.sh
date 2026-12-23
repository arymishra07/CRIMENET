#!/usr/bin/env bash
# The review of an invoice from upload to report, with invented papers on throwaway services.
#   bash scripts/demo-review.sh                  papers of seed 2026
#   bash scripts/demo-review.sh --seed 7         two of the papers are drawn anew from this number
#   bash scripts/demo-review.sh --hold           keeps everything running afterwards, until Ctrl+C
# Needs Docker, `bun install --frozen-lockfile` in server, and the image crimenet/documents:local (or another
# one named in DEMO_DOCUMENTS_IMAGE). DEMO_PORT changes the port, DEMO_LOG_DIR keeps papers, logs and the export.
# DEMO_PROGRAM runs another program on the same services, such as scripts/open-case/run.ts. With COMPOSE_PROFILES=graph
# or names, or both with a comma between, it has the real graph or name reader as well.
# A second run beside the first needs another COMPOSE_PROJECT_NAME, DEMO_PORT and DEMO_SCANNER_HOST, such as 127.0.0.3.
set -u
cd "$(dirname "$0")/.." || exit 1
. scripts/clean-env.sh

args=("$@")
case " $* " in *" --seed "*) ;; *) args+=(--seed 2026) ;; esac

native() { cygpath -m "$1" 2>/dev/null || echo "$1"; }
folder="$(native "${DEMO_LOG_DIR:-$(mktemp -d)}")"
mkdir -p "$folder/trust"
chmod 755 "$folder" "$folder/trust"
FIXTURE_PASSWORD="$(od -An -N20 -tx1 /dev/urandom | tr -d ' \n')"
export FIXTURE_PASSWORD DEMO_PORT="${DEMO_PORT:-4391}" DEMO_TRUST_FOLDER="$folder/trust"
if (exec 3<>"/dev/tcp/127.0.0.1/$DEMO_PORT") 2>/dev/null; then
  echo "Port $DEMO_PORT is in use. Choose another one with DEMO_PORT."
  exit 1
fi

compose() { docker compose -f docker-compose.demo.yml "$@"; }
trap 'compose down > /dev/null 2>&1; [ -n "${DEMO_LOG_DIR:-}" ] || rm -rf "$folder"' EXIT
echo "Starting throwaway services."
if ! compose up -d --force-recreate --wait > "$folder/services.log" 2>&1; then
  tail -5 "$folder/services.log"
  echo "The throwaway services did not start."
  exit 1
fi
at() { compose port "$1" "$2"; }
addresses=(
  DATABASE_URL="postgresql://fixture:$FIXTURE_PASSWORD@$(at postgres 5432)/fixture" S3_ENDPOINT="http://$(at objectstore 9000)"
  INNGEST_BASE_URL="http://$(at inngest 8288)" DOCUMENT_ANALYSIS_SERVICE_URL="http://$(at documents 8000)"
  DEMO_DOCUMENTS_CONTAINER="$(compose ps -q documents)"
)
case ",${COMPOSE_PROFILES:-}," in *,graph,*) addresses+=(NEO4J_URI="bolt://$(at neo4j 7687)") ;; esac
case ",${COMPOSE_PROFILES:-}," in *,names,*) addresses+=(NER_SERVICE_URL="http://$(at names 8000)") ;; esac
(cd server && clean "${addresses[@]}" FIXTURE_PASSWORD="$FIXTURE_PASSWORD" DEMO_PORT="$DEMO_PORT" DEMO_SCANNER_HOST="${DEMO_SCANNER_HOST:-}" DEMO_FOLDER="$folder" DEMO_TRUST_FOLDER="$DEMO_TRUST_FOLDER" \
  bun --no-env-file "${DEMO_PROGRAM:-scripts/demo-review/run.ts}" "${args[@]}")
