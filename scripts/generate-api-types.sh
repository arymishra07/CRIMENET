#!/usr/bin/env bash
set -e

echo "Generating OpenAPI JSON..."
cd server
bun run src/openapi/generate-spec.ts

echo "Generating TypeScript types..."
cd ../client
bunx openapi-typescript ../server/openapi.json -o ./lib/api/generated-types.ts

echo "Done!"
