# Deployment

`docker-compose.yml` is for a demo on one computer: it publishes the web app and the API on `127.0.0.1` only and turns
on sample sign-in and the job runner's development mode. An agency's own installation uses
`docker-compose.private.yml`. The two share no container, volume, network or settings file.

**Nobody has run the whole private installation yet.** What only an operator can supply or decide is in
[docs/OPERATOR-WORK.md](docs/OPERATOR-WORK.md). Go through the limits and legal items in [HANDOFF.md](HANDOFF.md) as well.

## Private installation

`DEPLOYMENT_PROFILE=private` is set in that file. The server then does not start when something is missing: an outside
provider or an unnamed host, no virus scanner, no second factor, sample sign-in, no real sign-in provider, addresses
without `https`, short or repeated secrets, no key for signed exports. The message names every setting at once and
shows no value. It cannot tell whether a scanner or a firewall is a good one.

1. **Settings.** `bun scripts/setup-env.ts .env.private` makes the file and most secrets. Give it to the one account that runs
   Docker (`chmod 600`). Never add it to Git. Add by hand:

   | Setting | Value |
   |---|---|
   | `PUBLIC_HOST` | Name that officers type, without `https://` |
   | `CRIMENET_VERSION` | Date and commit of this release, a new one each time |
   | `CLAMAV_HOST` | ClamAV server inside the network, port 3310. Not a stand-in |
   | `LEDGER_DB_PASSWORD`, `INNGEST_EVENT_KEY`, `INNGEST_SIGNING_KEY` | Each a value of its own from `openssl rand -hex 32` |
   | `LEDGER_SIGNING_KEY_FILE`, `LEDGER_KEY_ID` | File with one value from `openssl rand -hex 32`, readable by user 1001 in the container; a name for it. Never changed later |
   | `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` | The agency's identity provider: its issuer address. It must hand over the e-mail address, and allow the return address `https://PUBLIC_HOST/api/auth/callback/oidc`. Its host also goes into `EGRESS_ALLOWLIST` |
   | `BOOTSTRAP_ADMIN_EMAIL` | First administrator |
   | `LLM_BASE_URL`, `EMBEDDING_BASE_URL` | Only with a model server inside the network; also in `EGRESS_ALLOWLIST` and `IN_BOUNDARY_HOSTS`. Without them the features that need a model stay off |

2. **Things that are not downloaded at the start**, because the inside network has no way out. On a machine that may
   reach the internet, fill and check these, then copy them over: the images; the two Neo4j plugins in the volume
   `neo4jplugins` (Graph Data Science and APOC of the same Neo4j version); the models of the name reader in `nermodels`.
3. **Check the file:** `docker compose -f docker-compose.private.yml --env-file .env.private config --quiet`.
4. **Reverse proxy** with the agency's certificate on this machine, from `https://PUBLIC_HOST` to
   `127.0.0.1:3000`. It must replace, not extend, the `X-Forwarded-For` header of the caller: tries to sign in are counted
   by that address.
5. **Firewall:** the network `edge` may reach the identity provider and the virus scanner, nothing else. The rest is in
   [docs/DEPLOYMENT-TOPOLOGIES.md](docs/DEPLOYMENT-TOPOLOGIES.md), "What the network must do".
6. **Start:** `docker compose -f docker-compose.private.yml --env-file .env.private up -d --wait`.
7. **Look:** `docker compose -f docker-compose.private.yml --env-file .env.private run --rm setup bun run ops:status`.
8. **Backups before the first real case:** [backups.md](server/docs/runbooks/backups.md), with one restore on another machine.

Releases and rollback: [migration.md](server/docs/runbooks/migration.md). Health and numbers:
[monitoring.md](server/docs/runbooks/monitoring.md). The `docker compose` commands further down are written for the local
stack; here they need the same two options `-f` and `--env-file`.

## Lost authenticator

Each person gets ten backup codes at set-up, and each code works once. Without phone and codes, someone else has to
act. There is no master code and no setting that lets one account skip the check.

1. **Another administrator:** Users, "Reset two-step". It asks for the administrator's own recent code and a reason.
   Check who is asking in person or by a known phone number, not by the address the request came from.
2. **No other administrator can sign in:** a supervisor, the officer directly below the station head, or the cyber
   security head of the station goes to the server itself, with written approval from the agency, and runs

   ```
   docker compose run --rm setup bun run second-factor:reset --email <account> --operator <your own account> --code <code of your own app> --reason "<why, and how identity was checked>"
   ```

Both remove the authenticator and backup codes of that one account, end its sessions, and leave an audit entry and a
high alert that name who did it and why. If the audit entry cannot be written, nothing is removed. The person still has
to sign in with Google or the identity provider, and sets up a new authenticator before anything opens. Handle the
alert on the security screen: until then the account needs a second approver to open protected files.

Step 2 checks who does it: the designation has to be "Supervisor" or "Cyber security head", of the station of the
locked account if it has one, with a code of the officer's own authenticator, and never for the own account. A station
needs both, so that one can help the other. If there is neither, nobody can use step 2: fill these posts before the
first real case. Whoever can run commands on the server can also change its database, and no check in the script stops
that. Keep that group small and named, and write down both names.

On the local stack two-step verification is off. `DEMO_REQUIRE_MFA=true` turns it on there.

## Too many tries to sign in

Before each way in, the browser solves a small sum that our server gives and checks. No outside service is asked, and
nobody has to look at pictures. Tries are counted for a quarter of an hour, in the database, separately for each way in:

| What | Limit in 15 minutes | Who has to wait then |
|---|---|---|
| A network address | 300 | New browsers on that address |
| A browser that has given a right code in the last 90 days | 60, its own count | That browser |
| Wrong codes for one account | 10 | That account's codes, everywhere |

The page says how long to wait. There is nothing to unlock by hand. Crossing a limit is one `LOGIN_FAILED` entry in the
audit log with the reason `too_many_tries`. If many officers have to wait at once, look for the address in the proxy's
log and block it there. `TRUST_PROXY=true` belongs only behind a proxy that writes `X-Forwarded-For` itself; without that
setting everybody behind the proxy shares one count.

"This was not me" on the page after signing in ends the person's other sessions and makes a high alert
(`SIGN_IN_NOT_MINE`) for the audit cell and an entry in the station's audit log. **It sends no message**: someone has to
look there.

## Changing sign-in credentials

**Passwords.** CrimeNet has none. The password, its length, its age and its reset belong to Google or the agency's
identity provider. Set those rules there.

**Authenticator apps** are changed by their owners under "Two-step verification": a code of the old app, a new QR code, a
code of the new one. The old app works until that last step. Then it, all old backup codes and all other sessions of the
account stop working.

- An authenticator older than `SECOND_FACTOR_MAX_DAYS` (90, allowed 30 to 365) has to be changed at the next sign-in.
  A line in the app says so from 14 days before. Work that is open is never cut off. A backup code is enough to get
  through this step.
- After the update to this version nobody is overdue. The set-up date of older authenticators is not known, so their
  days count from the update.
- **Stations take turns.** The first authenticator of an account falls due up to a third of the limit earlier, by the turn
  of its station: with 90 days, after 62, 69, 76, 83 or 90 days. Later ones have the full 90 days, so the turns stay
  apart. Accounts without a station have the full term from the start.
- An administrator can ask one account or a whole station for new ones: Users, "New authenticator" or "New
  authenticators for a station", with a reason. It applies at the next sign-in, or now, which signs the people out.
- A restored suspension, a changed role, a transfer and a promotion ask for a new one by themselves.
- A stolen phone is not a case for this: whoever holds the phone may be able to make the change. Suspend the account
  first, have the identity provider end its sign-ins, then use "Reset two-step" and restore it once the owner has been
  checked in person.

### Changing the sign-in secret

`BETTER_AUTH_SECRET` signs the sign-in cookies and encrypts the stored authenticators and backup codes. **Never just
replace it: every account with an authenticator would be locked out.** A command puts the new value in front and keeps
the old ones:

1. `bun scripts/change-secret.ts sign-in .env.private` says what it would do and changes nothing. Without a file name it
   takes `.env`.
2. The same with `--apply` asks for the word CHANGE and then writes. The value is made on this machine and never shown.
   The old file stays beside it as `<file>.before-<time>`, readable for your account only. Git ignores both.
3. Restart every copy of the server together: `docker compose up -d --no-deps server`. Wrong settings stop the start
   with a message that does not show the value.
4. Sign in once. Then put the kept file into the safe with the other old secrets, or remove it. It holds all secrets.

`ops:status` and `/api/health/ready` tell how many days old the secret is. From 181 days on, `ops:status` says `CHANGE`;
its exit code stays the same. "Not known" stands there until the first change, or with a file that `setup-env.ts` made
before this version. Settings kept in files of their own (`BETTER_AUTH_SECRET_FILE`) are not touched by the command. By
hand, the setting is `BETTER_AUTH_SECRETS=2:<newer value>,1:<new value>`, newest first, with `BETTER_AUTH_SECRET` left as
it is.

| | After the change |
|---|---|
| Open sign-ins | End. Everybody signs in again once; a sign-in that was under way at Google starts again |
| Authenticators and backup codes | Keep working, as long as the old value is kept |
| New authenticators and backup codes | Stored with the newest value. An old one is rewritten when its owner changes it |
| Tries counted so far, browsers known so far | Start again |

**How long the old value stays:** until nothing is stored with it. Count with the newest number in place of `1`:

```
SELECT count(*) FROM "twoFactor" WHERE "secret" NOT LIKE '$ba$1$%' OR "backupCodes" NOT LIKE '$ba$1$%';
```

That takes up to `SECOND_FACTOR_MAX_DAYS` and each person's next sign-in after it. To be faster, ask each station for new
authenticators. For accounts that never come back use "Reset two-step". At 0, take the old entry out of the list; the
first time, give `BETTER_AUTH_SECRET` the newest value instead. The list itself stays for good, because what is stored
names its number. Keep the retired value sealed for as long as you keep database backups from its time.

**If the value has leaked**, someone who also has a copy of the database can work out codes. Change it, then ask every
station for new authenticators with "Now", and change your own.

### Changing the service key

`INTERNAL_SERVICE_KEY` is one value for the server, the ledger and the three Python services. During a change the four
services accept two, the new one and the one before; the server sends the new one only. **Keep this order.** A private
installation adds its `-f` and `--env-file` to each command.

1. `bun scripts/change-secret.ts service add [file]`, then again with `--apply`. It makes the new value and moves the
   present one to `INTERNAL_SERVICE_KEY_PREVIOUS`.
2. Restart the four services one by one, each with `docker compose up -d --no-deps --wait <service>`: `ledger-service`,
   `ner-service`, `face-recognition-service`, `document-analysis-service`. They now accept both.
3. Restart the server: `docker compose up -d --no-deps server`. It now sends the new one.
4. Look at `ops:status`, and process one file. Then `bun scripts/change-secret.ts service remove [file]` with `--apply`,
   and step 2 again. The old value is now refused. Until this is done `ops:status` says that a change is open.

If the server is restarted before the services, they refuse it until they have been restarted too. Nobody has to sign in
again. A service that exists only once is away for the seconds of its own restart, the name reader for as long as it
loads its models: a processing step is tried three more times, and files without a ledger entry every 15 minutes. Look
for failed files afterwards.

**Aadhaar numbers.** The name reader never keeps them; it keeps a value worked out with a key, to find the same number
again. That key was the service key. The first `service add` therefore writes the old value to `AADHAAR_MATCH_KEY` as
well, and it stays there for good: with another one, numbers in old and new files no longer match. If the service key
has leaked, someone who also has a copy of the database can find the numbers by trying all of them, and changing the
service key does not help against that.
