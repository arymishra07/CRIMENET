# Development data

Loaded by `bash scripts/dev-up.sh --samples`, inside the stack. With Bun on the computer and the stack running also:

    cd server && bun install && bun run dev:seed        # small cases
    cd server && bun run dev:seed:ring                  # one large case: calls, transfers, map
    cd server && bun run dev:seed:open-case             # one complete published case, see open-case/README.md

`seed.ts` signs in with the development sign-in and registers fictional cases, uploads their files and imports them
through the same endpoints an officer uses; `sample-data.ts` holds the made-up content. `seed-ring.ts` does the same for
a fraud ring. Its people and who owns which phone or account are then written straight into the database
(`ring-people.ts`), marked confirmed. Running them twice adds nothing. Not part of any production image.
