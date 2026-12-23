#!/usr/bin/env bash
# Starts CrimeNet on this computer: makes the local secrets, builds the images, starts them and waits until they answer.
#
#   bash scripts/dev-up.sh              what every case needs, and what was chosen last time
#   bash scripts/dev-up.sh --samples    also loads made-up sample cases and one complete published case
#   bash scripts/dev-up.sh --names      also finds names, places and numbers in running text (4 GB of disk, up to 3 GB of memory while it reads)
#   bash scripts/dev-up.sh --faces      also compares faces in photos
#   bash scripts/dev-up.sh --recorder   also records direct changes in the database and the file store
#   bash scripts/dev-up.sh --all        all three
#   bash scripts/dev-up.sh --small      none of the three
set -euo pipefail
cd "$(dirname "$0")/.."
# Git Bash on Windows would rewrite the paths inside the containers.
export MSYS_NO_PATHCONV=1
# The choice is kept in .env, where Compose and the server read it.
unset COMPOSE_PROFILES

fail() { echo "$*" >&2; exit 1; }
setting() { sed -n "s/^$1=//p" .env | tr -d '\r' | tail -1; }

samples="" change="" add=""
for word in "$@"; do
  case "$word" in
    --names|--faces|--recorder) add="$add ${word#--}" ;;
    --all) add="names faces recorder" ;;
    --small) change=small ;;
    --samples) samples=yes ;;
    -h|--help) sed -n '2,11s/^# \{0,1\}//p' "$0"; exit 0 ;;
    *) fail "Unknown option $word. See: bash scripts/dev-up.sh --help" ;;
  esac
done

memory="$(docker info --format '{{.MemTotal}}' 2>/dev/null)" && [ "${memory:-0}" -gt 0 ] 2>/dev/null \
  || fail "Docker does not answer. Start Docker Desktop, wait until it says that it is running, then try again."
engine="$(docker version --format '{{.Server.Version}}')"
[ "${engine%%.*}" -ge 25 ] || fail "This needs Docker Engine 25 or newer; here it is $engine. Update Docker Desktop, then try again."
memory=$((memory / 1048576))

more_memory() {
  cat <<TEXT
Give Docker 4 GB or more (3 GB on a computer that has only 4 GB), then run the same command again:
  Docker Desktop > Settings > Resources > Memory, then "Apply & restart".
  If that page says that Windows manages it (WSL 2): put these lines into the file .wslconfig in your user folder,
      [wsl2]
      memory=4GB
      swap=8GB
  run  wsl --shutdown  and start Docker Desktop again. If the file is there already, change only these two values.
TEXT
}
# All services together take about 2 GB at rest. With less than this the build or the start breaks after a long wait.
if [ "$memory" -lt 2500 ]; then
  echo "Docker has only $memory MB of memory. CrimeNet needs at least 2500 MB, so nothing was built or started." >&2
  more_memory >&2
  exit 1
fi
# Building the web app takes up to 3.5 GB with its type check and about 1.7 GB without, besides what already runs.
unset BUILD_WITHOUT_TYPE_CHECK
if [ "$memory" -lt 6000 ]; then
  export BUILD_WITHOUT_TYPE_CHECK=true
  echo "Docker has $memory MB of memory, so the web app is built without its type check. It works the same; the tests check the types."
fi

if command -v bun >/dev/null 2>&1; then
  bun scripts/setup-env.ts
else
  # On Linux the file has to belong to the person who runs this, not to root.
  me=(); [ "$(uname -s)" != Linux ] || me=(--user "$(id -u):$(id -g)")
  docker run --rm ${me[@]+"${me[@]}"} -v "$(pwd -W 2>/dev/null || pwd):/repo" -w /repo oven/bun:1.3.14 bun scripts/setup-env.ts /repo/.env
fi

parts=""
[ -n "$change" ] || parts="$(setting COMPOSE_PROFILES | tr ',' ' ')"
chosen=""
for part in names faces recorder; do
  case " $parts $add " in *" $part "*) chosen="${chosen:+$chosen,}$part" ;; esac
done
if grep -q '^COMPOSE_PROFILES=' .env; then
  sed -i.before "s/^COMPOSE_PROFILES=.*/COMPOSE_PROFILES=$chosen/" .env && rm -f .env.before
else
  printf 'COMPOSE_PROFILES=%s\n' "$chosen" >> .env
fi

web="$(setting CLIENT_PORT)"; web="${web:-3000}"
api="$(setting API_PORT)"; api="${api:-4000}"
if [ -z "$(docker compose ps -q client server 2>/dev/null)" ]; then
  for port in "$web" "$api"; do
    ! (exec 3<>"/dev/tcp/127.0.0.1/$port") 2>/dev/null \
      || fail "Port $port is already used by another program. Close it, or set CLIENT_PORT and API_PORT in .env to free ports."
  done
fi

need=3000; case "$chosen" in *names*) need=5500 ;; esac
[ "$memory" -ge "$need" ] || echo "Docker has $memory MB of memory. Below $need MB it may be slow or stop; close other containers."

# One image after another: gentle on a small computer, and a download that breaks off does not stop the others.
# What was finished is kept, so the next try goes on from there.
images=(ledger-service server setup client document-analysis-service)
case ",$chosen," in *,names,*) images+=(ner-service) ;; esac
case ",$chosen," in *,faces,*) images+=(face-recognition-service) ;; esac
echo "Building ${#images[@]} images. The first time this downloads a few GB and takes a while; later it takes seconds."
number=0
for service in "${images[@]}"; do
  number=$((number + 1))
  echo; echo "== Image $number of ${#images[@]}: $service"
  try=1
  until docker compose build "$service"; do
    if [ "$try" -ge 3 ]; then
      echo "$service could not be built. What was finished is kept. Look at the last lines above:" >&2
      echo "- \"cannot allocate memory\", \"ResourceExhausted\" or \"Killed\": Docker has too little memory ($memory MB)." >&2
      more_memory >&2
      echo "- Anything else: check the internet connection and the free disk space, then run the same command again." >&2
      exit 1
    fi
    try=$((try + 1))
    echo "The build stopped. Trying again in 10 seconds."
    sleep 10
  done
done

# What was started before and is not wanted any more.
for pair in names:ner-service faces:face-recognition-service recorder:record-collector; do
  case ",$chosen," in *",${pair%%:*},"*) ;; *) docker compose --profile "${pair%%:*}" rm -sf "${pair#*:}" >/dev/null 2>&1 || true ;; esac
done

docker compose up -d --wait
docker compose ps --format 'table {{.Service}}\t{{.Status}}'

if [ -n "$samples" ]; then
  for script in seed seed-ring seed-open-case; do
    docker compose run --rm --no-deps -T -e CRIMENET_URL=http://client:3000 -e "CRIMENET_ORIGIN=http://localhost:$web" \
      setup bun "scripts/dev/$script.ts"
  done
fi

cat <<TEXT

CrimeNet runs: http://localhost:$web
Also started: ${chosen:-nothing besides what every case needs}
Stop it:        docker compose stop
Start it again: docker compose up -d --wait
TEXT
