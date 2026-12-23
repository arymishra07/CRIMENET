#!/usr/bin/env bash
# Measures the optional second reader on invented papers: today's reading alone, and beside it. See docs/implementation/M20.md.
#   bash scripts/second-reader-measure.sh --stand-in [--papers 8]              tries the script. Nothing leaves this computer
#   ANTHROPIC_API_KEY=... bash scripts/second-reader-measure.sh --paid-run-approved [--papers 8] [--limit-usd 3]
# The second form sends pages and cut-outs of invented papers to the provider and costs money. The limit ends the run before
# a question could pass it. CLAUDE_MODEL chooses another model. The key is read from the environment and never printed.
# Needs Docker and the image crimenet/documents:local (or another one named in DEMO_DOCUMENTS_IMAGE). MEASURE_DIR, a new
# folder, keeps the papers and answers; without it only the result file stays.
set -euo pipefail
cd "$(dirname "$0")/.."
. scripts/clean-env.sh

mode="" papers="" limit=3
while [ $# -gt 0 ]; do
  case "$1" in
    --stand-in | --paid-run-approved) [ -z "$mode" ] || { echo "Choose one of --stand-in and --paid-run-approved."; exit 1; }; mode="$1" ;;
    --papers) papers="${2:-}"; shift; [[ "$papers" =~ ^[1-9][0-9]*$ ]] || { echo "--papers needs a number."; exit 1; } ;;
    --limit-usd) limit="${2:-}"; shift; [[ "$limit" =~ ^[0-9]+(\.[0-9]{1,2})?$ ]] || { echo "--limit-usd needs a number."; exit 1; } ;;
    *) echo "Not known: $1"; exit 1 ;;
  esac
  shift
done
if [ -z "$mode" ]; then echo "This run would send invented papers to a paid service. Nothing was started. Say --paid-run-approved to allow it, or --stand-in to try the script without it."; exit 1; fi
if [ "$mode" = --paid-run-approved ] && [ -z "${ANTHROPIC_API_KEY:-}" ]; then echo "ANTHROPIC_API_KEY is not set. Nothing was started."; exit 1; fi

native() { cygpath -m "$1" 2>/dev/null || echo "$1"; }
folder="$(native "${MEASURE_DIR:-$(mktemp -d)}")"
if [ -n "$(ls -A "$folder" 2>/dev/null)" ]; then echo "$folder is not empty. Give a new folder."; exit 1; fi
mkdir -p "$folder/inputs" "$folder/cuts"
chmod 777 "$folder" "$folder/inputs" "$folder/cuts" # the container writes as its own user
trap '[ -n "${MEASURE_DIR:-}" ] || rm -rf "$folder"' EXIT
image="${DEMO_DOCUMENTS_IMAGE:-crimenet/documents:local}"
root="$(native "$PWD")"
export MSYS_NO_PATHCONV=1
container() { docker run --rm --network none -w /app -v "$root/document-analysis-service:/app:ro" -v "$root/server/scripts:/scripts:ro" -v "$folder:/out" -e PYTHONDONTWRITEBYTECODE=1 -e OMP_THREAD_LIMIT=1 "$image" python "$@"; }

# Made-up settings: none of these services is started, and the only database is the one that nobody listens on.
made_up=made-up-value-for-this-measurement-only
settings=(NODE_ENV=development DATABASE_URL=postgresql://fixture:none@127.0.0.1:9/fixture BETTER_AUTH_SECRET=$made_up BETTER_AUTH_URL=http://localhost:9 INTERNAL_SERVICE_KEY=$made_up
  GATEWAY_SECRET_TOKEN=$made_up WATERMARK_HMAC_SECRET=$made_up S3_ENDPOINT=http://127.0.0.1:9 S3_BUCKET=fixture S3_ACCESS_KEY_ID=fixture S3_SECRET_ACCESS_KEY=$made_up)
# There are no cases here, only invented papers, so there is no case to ask how sensitive the text is. The proxy that
# clean-env.sh sets leads nowhere; the provider's address is the one host this process can reach.
sending=(EGRESS_MODE=open EXTERNAL_PROVIDER_ALLOWED_CLASSIFICATIONS=RESTRICTED CLAUDE_MODEL="${CLAUDE_MODEL:-claude-opus-5-6}")
[ "$mode" = --stand-in ] || sending+=(NO_PROXY=api.anthropic.com)
script() { (cd server && clean "${settings[@]}" "$@"); }
bun=(bun --no-env-file)

container /scripts/second-reader/prepare.py /out font
script "${bun[@]}" scripts/benchmark/draw.ts "$folder"
script "${bun[@]}" scripts/second-reader/measure.ts choose "$folder" $papers
container /scripts/second-reader/prepare.py /out scans
container /scripts/benchmark/read_inputs.py /out current
script "${bun[@]}" scripts/second-reader/measure.ts places "$folder"
container /scripts/second-reader/prepare.py /out cuts
# On standard input, because a command line can be read by every program on this computer.
printf '%s' "${ANTHROPIC_API_KEY:-}" | script "${sending[@]}" "${bun[@]}" scripts/second-reader/measure.ts ask "$folder" "$mode" --limit-usd "$limit"
if [ -n "${MEASURE_DIR:-}" ]; then echo "Result file: $folder/result.json"; else
  mkdir -p server/logs && result="server/logs/second-reader-$(date +%Y%m%d-%H%M%S).json" && cp "$folder/result.json" "$result" && echo "Result file: $PWD/$result"; fi
