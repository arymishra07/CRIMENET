#!/usr/bin/env bash
# Shows on throwaway services that a change made without the application is found and reported with the right account.
#   bash scripts/prove-outside-change.sh [--wait]
# Starts the database and the file store of docker-compose.yml under a project name of its own, with invented settings,
# invented files and no open ports, first with one shared key and then with separate accounts. Takes about two minutes.
# The recorder is really stopped, but its last sign of life is dated back by three minutes; --wait waits for them instead.
# Removes only what it started. Needs the image crimenet/server-tools:local for its packages; the code is that of this checkout.
set -u
cd "$(dirname "$0")/.." || exit 1
root="$(pwd -W 2>/dev/null || pwd)"
export MSYS_NO_PATHCONV=1
project=${PROOF_PROJECT:-crimenet-m27proof}
desk="$project-desk"
folder="$(mktemp -d)"
settings="$(cygpath -m "$folder" 2>/dev/null || echo "$folder")"
compose() { docker compose -p "$project" --project-directory "$settings" --env-file "$settings/.env" -f "$root/docker-compose.yml" "$@"; }
code=(-v "$root/server/src:/app/src:ro" -v "$root/server/scripts:/app/scripts:ro" -v "$root/server/prisma:/app/prisma:ro")
machine=(-v "${project}_objectlog:/store-log" -v "${project}_pglog:/database-log:ro" -v "${project}_objectdata:/store-data" -e "DESK_URL=http://$desk:8080")
tool() { compose run --rm --no-deps -T "${code[@]}" "${machine[@]}" setup "$@"; }
show() { tee -a "$folder/all.log" | grep -E "^PROOF|^error|Error:" ; return "${PIPESTATUS[0]}"; }

finish() {
  docker rm -f "$desk" "$project-postgres-1" "$project-objectstore-1" > /dev/null 2>&1
  for name in $(docker volume ls -q --filter "label=com.docker.compose.project=$project"); do docker volume rm "$name" > /dev/null 2>&1; done
  docker network rm "${project}_default" > /dev/null 2>&1
  rm -f "$folder/.env"
  echo "Everything that was written: $settings/all.log"
}
trap finish EXIT

bun scripts/setup-env.ts "$settings/.env" > /dev/null || exit 1
compose up -d --wait postgres objectstore > "$folder/start.log" 2>&1 || { cat "$folder/start.log"; exit 1; }
tool bun x prisma migrate deploy > "$folder/migrate.log" 2>&1 || { tail -20 "$folder/migrate.log"; exit 1; }
compose run -d --name "$desk" --no-deps "${code[@]}" setup bun scripts/outside-change/desk.ts > /dev/null 2>&1 || exit 1
echo "One shared key, as before:"
tool bun scripts/outside-change/shared.ts 2>&1 | show; shared=${PIPESTATUS[0]}

bun scripts/setup-env.ts "$settings/.env" --own-accounts > /dev/null || exit 1
compose up -d --wait postgres objectstore > "$folder/start.log" 2>&1 || { cat "$folder/start.log"; exit 1; }
echo "Separate accounts:"
tool bun scripts/outside-change/separate.ts "$@" 2>&1 | show; separate=${PIPESTATUS[0]}
people="$(tool sh -c 'a="bun scripts/direct-accounts.ts"; $a add asha && $a list && $a end asha; $a add crimenet_app || echo refused' 2>> "$folder/all.log")"
if [[ "$people" == *"File store account asha, password"*$'FILES\tasha\tPERSON'*"can no longer sign in"*refused ]]; then
  echo "PROOF ok    the command for personal accounts"
else
  echo "PROOF WRONG the command for personal accounts"; separate=1
fi
if docker exec "$project-postgres-1" psql -w -U ravi -d crimenet -c 'SELECT 1' > /dev/null 2>&1; then
  echo "PROOF WRONG no account can be used inside the container without its password"; separate=1
else
  echo "PROOF ok    no account can be used inside the container without its password"
fi
if docker exec -e PGPASSWORD="$(sed -n 's/^BACKUP_DB_PASSWORD=//p' "$folder/.env" | tr -d '\r')" "$project-postgres-1" pg_dump -w -U crimenet_backup -d crimenet --format=custom > /dev/null; then
  echo "PROOF ok    the backup account can make a backup"
else
  echo "PROOF WRONG the backup account can make a backup"; separate=1
fi
[ "$shared" = 0 ] && [ "$separate" = 0 ]
