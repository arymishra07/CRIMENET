#!/usr/bin/env bash
# Do the generated files and the migrations still match the source?
#   bash scripts/check-drift.sh              both parts
#   bash scripts/check-drift.sh files        API description, client types, .env.example, permission table
#   bash scripts/check-drift.sh database     Prisma schema against the migrations, on a throwaway Postgres (Docker)
# Needs `bun install --frozen-lockfile` in server and client, and `bun run db:generate` in server.
# A file that differs is left as newly made, ready to be committed. No setting of the caller is used.
set -u
cd "$(dirname "$0")/.." || exit 1
. scripts/clean-env.sh
part="${1:-all}"
case "$part" in all|files|database) ;; *) echo "Unknown part: $part"; exit 1 ;; esac
work="$(mktemp -d)"
container="crimenet-drift-$$"
trap 'rm -rf "$work"; docker rm -f "$container" > /dev/null 2>&1' EXIT
failed=0

run() { "$@" > "$work/log" 2>&1 || { cat "$work/log"; echo "FAILED: $*"; exit 1; }; }

if [ "$part" != database ]; then
  generated=(server/openapi.json client/lib/api/generated-types.ts .env.example server/docs/rbac-matrix.md)
  mkdir "$work/before"
  for file in "${generated[@]}"; do cp "$file" "$work/before/$(basename "$file")"; done
  # Made up, only so that the settings can be read. Nothing is contacted.
  made_up=(
    DATABASE_URL=postgresql://made:up@127.0.0.1:9/none BETTER_AUTH_URL=http://localhost:4000 BETTER_AUTH_SECRET=made-up-for-the-drift-check-only-1
    INTERNAL_SERVICE_KEY=made-up-for-the-drift-check-only-2 GATEWAY_SECRET_TOKEN=made-up S3_ENDPOINT=http://127.0.0.1:9 S3_BUCKET=none
    S3_ACCESS_KEY_ID=made-up S3_SECRET_ACCESS_KEY=made-up
  )
  (cd server && run clean "${made_up[@]}" bun run gen:openapi) || exit 1
  (cd server && run clean "${made_up[@]}" bun run env:example) || exit 1
  (cd server && run clean bun test --isolate --preload ./test/setup.ts test/authz-matrix.test.ts) || exit 1
  (cd client && run clean bun run gen:api) || exit 1
  for file in "${generated[@]}"; do
    before="$work/before/$(basename "$file")"
    if diff --strip-trailing-cr "$before" "$file" > "$work/diff"; then
      cp "$before" "$file" # The same text: keeps the line endings of this checkout.
      echo "same     $file"
    else
      echo "DIFFERS  $file"
      head -20 "$work/diff"
      failed=1
    fi
  done
fi

if [ "$part" != files ]; then
  password="$(od -An -N16 -tx1 /dev/urandom | tr -d ' \n')"
  image="$(sed -n 's/^ *image: *\(pgvector[^ ]*\).*/\1/p' docker-compose.test.yml | tr -d '\r' | head -1)"
  MSYS_NO_PATHCONV=1 docker run -d --name "$container" --tmpfs /var/lib/postgresql/data -p 127.0.0.1::5432 \
    -e POSTGRES_USER=fixture -e POSTGRES_DB=fixture -e POSTGRES_PASSWORD="$password" "$image" > /dev/null || exit 1
  for _ in $(seq 60); do
    docker exec "$container" pg_isready -q -h 127.0.0.1 -U fixture -d fixture && break
    sleep 1
  done
  database="DATABASE_URL=postgresql://fixture:$password@$(docker port "$container" 5432 | head -1)/fixture"
  (cd server && run clean "$database" bun run db:migrate:deploy) || exit 1
  (cd server && clean "$database" bun x prisma migrate diff --from-config-datasource --to-schema prisma/schema --exit-code) > "$work/diff" 2>&1
  case $? in
    0) echo "same     migrations and prisma/schema" ;;
    2) echo "DIFFERS  the migrations do not make what prisma/schema describes:"; cat "$work/diff"; failed=1 ;;
    *) cat "$work/diff"; exit 1 ;;
  esac
fi

[ "$failed" = 0 ] && echo "No drift." || { echo "DRIFT: make the files again, or write the missing migration, and commit."; exit 1; }
