# Release and rollback

## A new release

1. Make a backup ([backups.md](backups.md)) and write down the running `CRIMENET_VERSION`.
2. Give the release a new `CRIMENET_VERSION` and build. **Never use a version twice**: the images of the one before are
   the way back.
3. `docker compose -f docker-compose.private.yml --env-file .env.private up -d --wait`. The one-time service `setup`
   checks the settings, applies the migrations and the graph constraints. The server starts only after it.
4. `bun run ops:status` in `setup`, then sign in and open one file.

There is a short interruption. Two versions side by side have not been tried.

## Rollback

1. Look at the table below. If one of its rows is in the release, follow it.
2. Set `CRIMENET_VERSION` back to the one before and run `up -d --wait --no-build`.
3. **Leave the database as it is.** Migrations only add; older code ignores what it does not know. There is no
   down-migration. Dropping the new tables would delete officers' decisions.
4. Restore a backup only when data is damaged. It loses all work since the backup.

`setup` of the older version sees migrations it does not know. It applies nothing in that case.

| Going back before | What happens | What to do |
|---|---|---|
| **M01** | The old code deletes a whole case when an approved erasure is executed | Do not. Correct forward |
| **M02** | Files the scanner flagged can be opened again | Do not. Correct forward |
| **M03** | Data of sensitive cases may leave the network again | Do not. Correct forward |
| M14 | Recordings stay stored, and the old code would send them to the PDF reader | Do not process recordings again |
| **M15**, approvals of a redacted export | The old code hands out packages without approval, with the originals in them | Close every open export first |
| **M16**, erasure requests | The old code does not know the new states of a request | Withdraw or refuse every open request first |
| M20 and later | Each has its own condition | The table "Updating and going back" in `HANDOFF.md` |

The older image of a **Python** service can be started alone. The documents image must be the one of M14 or later as
long as the server is.

## First start

1. Set `BOOTSTRAP_ADMIN_EMAIL`. `setup` makes the invitation of the first administrator.
2. That person signs in with this address at the identity provider and sets up the authenticator.
