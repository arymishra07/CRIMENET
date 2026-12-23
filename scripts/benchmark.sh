#!/usr/bin/env bash
# Measures the evidence checks on invented files, only on this computer. See docs/implementation/M17.md.
#   bash scripts/benchmark.sh                    everything, against the older versions too
#   bash scripts/benchmark.sh rules              one part alone: rules, files, series or server (or "files,series")
#   bash scripts/benchmark.sh all --no-baseline  the current version only
# Needs Docker (not for "rules"), git, `bun install --frozen-lockfile` and `bun x prisma generate` in server, and the
# image crimenet/documents:local (or another one named in DEMO_DOCUMENTS_IMAGE). BENCHMARK_DIR keeps files, logs and
# results; without it only the result file stays. BENCHMARK_PORT changes the port of the server part.
set -u
cd "$(dirname "$0")/.." || exit 1
. scripts/clean-env.sh

parts="${1:-all}"
[ "$parts" = all ] && parts=rules,files,series,server
case ",$parts," in *,rules,*|*,files,*|*,series,*|*,server,*) ;; *) echo "Parts: rules, files, series, server."; exit 1 ;; esac
baseline=yes; [ "${2:-}" = --no-baseline ] && baseline=no

native() { cygpath -m "$1" 2>/dev/null || echo "$1"; }
folder="$(native "${BENCHMARK_DIR:-$(mktemp -d)}")"
if [ -n "$(ls -A "$folder" 2>/dev/null)" ]; then echo "$folder is not empty. Give a new folder: results of two runs must not be mixed."; exit 1; fi
mkdir -p "$folder/inputs" "$folder/trust"
chmod 777 "$folder" "$folder/inputs" "$folder/trust" # the container writes as its own user
FIXTURE_PASSWORD="$(od -An -N20 -tx1 /dev/urandom | tr -d ' \n')"
export FIXTURE_PASSWORD DEMO_PORT="${BENCHMARK_PORT:-4491}" DEMO_TRUST_FOLDER="$folder/trust"
image="${DEMO_DOCUMENTS_IMAGE:-crimenet/documents:local}"
export DEMO_DOCUMENTS_IMAGE="$image"
compose() { docker compose -p "crimenet-m17-benchmark-$$" -f docker-compose.demo.yml "$@"; } # of this run only
# Older versions are unpacked here, a folder that git ignores: beside this server's packages, so that nothing is fetched for them.
versions="$(native "$PWD/server/logs/benchmark-versions-$$")"
finish() { compose down > /dev/null 2>&1; rm -rf "$versions" 2> /dev/null || { sleep 3; rm -rf "$versions"; }; [ -n "${BENCHMARK_DIR:-}" ] || rm -rf "$folder"; }
trap finish EXIT
trap 'exit 1' INT TERM
script() { (cd server && clean DEMO_DOCUMENTS_IMAGE="$image" BENCHMARK_VERSIONS="$versions" "$@"); }

if [ "$baseline" = yes ]; then
  for commit in $(script bun --no-env-file --eval 'const { BASELINES } = await import("./scripts/benchmark/baselines.ts"); console.log(Object.values(BASELINES).map((one) => one.commit).join(" "))'); do
    mkdir -p "$versions/$commit"
    if ! git archive "$commit" server document-analysis-service | tar x -C "$versions/$commit"; then
      echo "Commit $commit is not in this repository, so nothing can be compared with it. Use --no-baseline."; exit 1
    fi
  done
fi
flag=(); [ "$baseline" = no ] && flag=(--no-baseline)
script bun --no-env-file scripts/benchmark/run.ts "$folder" "$parts" ${flag[@]+"${flag[@]}"} || exit 1

# One version of the server on services of its own, which are thrown away before the next one starts.
serve() {
  if (exec 3<>"/dev/tcp/127.0.0.1/$DEMO_PORT") 2>/dev/null; then echo "Port $DEMO_PORT is in use. Choose another one with BENCHMARK_PORT."; return 1; fi
  if ! compose up -d --force-recreate --wait > "$folder/$1-services.log" 2>&1; then tail -5 "$folder/$1-services.log"; return 1; fi
  at() { compose port "$1" "$2"; }
  script DATABASE_URL="postgresql://fixture:$FIXTURE_PASSWORD@$(at postgres 5432)/fixture" S3_ENDPOINT="http://$(at objectstore 9000)" \
    INNGEST_BASE_URL="http://$(at inngest 8288)" DOCUMENT_ANALYSIS_SERVICE_URL="http://$(at documents 8000)" FIXTURE_PASSWORD="$FIXTURE_PASSWORD" DEMO_PORT="$DEMO_PORT" \
    bun --no-env-file scripts/benchmark/run-server.ts "$folder" "$1" "$2"
  local ended=$?
  compose down > /dev/null 2>&1
  return $ended
}
case ",$parts," in *,server,*)
  serve current "$(native "$PWD/server")" || exit 1
  [ "$baseline" = no ] || serve before "$versions/5854cce/server" || echo "The older server could not be measured. Its cases are reported as not run."
esac
script bun --no-env-file scripts/benchmark/report.ts "$folder" || exit 1
result="server/logs/benchmark-$(date +%Y%m%d-%H%M%S).json" # a folder that git ignores
if [ -n "${BENCHMARK_DIR:-}" ]; then echo "Result file: $folder/result.json"; else mkdir -p server/logs && cp "$folder/result.json" "$result"; echo "Result file: $PWD/$result"; fi
