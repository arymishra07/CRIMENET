#!/usr/bin/env bash
# Backup and recovery drill: invented data on throwaway services is backed up, the services are destroyed, and
# new empty ones get everything back. What came back is compared row by row and file by file.
#   bash scripts/restore-drill.sh
# Needs Docker and `bun install --frozen-lockfile` in server and ledger-service, and the database client made once
# (`bun run db:generate` in server). DRILL_LOG_DIR keeps the backup, the logs and drill.json. DRILL_LEDGER_PORT
# changes the port of the ledger. It never touches the normal stack and it is not the backup job of an installation.
set -u
cd "$(dirname "$0")/.." || exit 1
. scripts/clean-env.sh

native() { cygpath -m "$1" 2>/dev/null || echo "$1"; }
folder="$(native "${DRILL_LOG_DIR:-$(mktemp -d)}")"
backup="$folder/backup"
if [ -e "$backup" ]; then
  echo "Refused: $backup already exists. Give an empty folder."
  exit 1
fi
FIXTURE_PASSWORD="$(od -An -N20 -tx1 /dev/urandom | tr -d ' \n')"
export FIXTURE_PASSWORD
compose() { docker compose -f docker-compose.drill.yml "$@"; }
if [ -n "$(compose ps -aq 2>/dev/null)" ]; then
  echo "Refused: containers of this drill already exist. Another drill may be running."
  exit 1
fi
mkdir -p "$backup"
trap 'compose down > /dev/null 2>&1; [ -n "${DRILL_LOG_DIR:-}" ] || rm -rf "$folder"' EXIT

fail() { echo "$1"; echo "THE DRILL FAILED."; exit 1; }
start() { compose up -d --wait > "$folder/services.log" 2>&1 || { tail -5 "$folder/services.log"; fail "The throwaway services did not start."; }; }
# The ports are new after every start.
step() {
  (cd server && clean FIXTURE_PASSWORD="$FIXTURE_PASSWORD" DRILL_FOLDER="$folder" DRILL_LEDGER_PORT="${DRILL_LEDGER_PORT:-4392}" \
    DATABASE_URL="postgresql://fixture:$FIXTURE_PASSWORD@$(cd .. && compose port postgres 5432)/fixture" \
    LEDGER_DATABASE_URL="postgresql://fixture:$FIXTURE_PASSWORD@$(cd .. && compose port ledger-db 5432)/fixture" \
    S3_ENDPOINT="http://$(cd .. && compose port objectstore 9000)" \
    bun --no-env-file scripts/restore-drill/run.ts "$@") || fail "Step \"$1\" did not succeed."
}
dump() { compose exec -T "$1" pg_dump -U fixture -d fixture --format=custom > "$backup/$1.dump" 2> "$folder/$1-dump.log" || fail "pg_dump of $1 failed, see $folder/$1-dump.log"; }
load() { compose exec -T "$1" pg_restore -U fixture -d fixture --exit-on-error --single-transaction --no-owner < "$backup/$1.dump" > "$folder/$1-restore.log" 2>&1 || fail "pg_restore of $1 failed, see $folder/$1-restore.log"; }

echo "== 1. Invented data on new, empty services"
start
step make

echo "== 2. Backup"
saved=$(date +%s)
# The databases first. A file is stored before its row is written, so every row in the dump then has its file.
dump postgres
dump ledger-db
step save-files
echo "   backup took $(($(date +%s) - saved)) s"

echo "== 3. Work that goes on after the backup"
step change

echo "== 4. The services are destroyed, and new ones started"
compose down > /dev/null 2>&1
[ -z "$(compose ps -aq)" ] || fail "The old containers are still there."
restored=$(date +%s)
start
step empty

echo "== 5. Restore"
load postgres
load ledger-db
step load-files
echo "   from nothing to restored in $(($(date +%s) - restored)) s"

echo "== 6. Is it the same?"
step compare
echo "The drill passed. This says nothing about a real installation, its size or its backups."
