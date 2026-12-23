# Health and numbers

## Is it well?

```
docker compose -f docker-compose.private.yml --env-file .env.private run --rm setup bun run ops:status
```

prints every service with `ok` or `NOT OK`, then how much work waits. The exit code is 1 when a service does not answer, so
it can be run by a timer. It prints states and numbers only.

It also says how old the sign-in secret is, with `CHANGE` from 181 days on, and whether a change of the service key was
left open. Neither changes the exit code, so a person has to read these lines. `/api/health/ready` gives the age too.

| Service | Checked by Docker | Asked by `ops:status` and `/api/health/ready` |
|---|---|---|
| Web app | Its start page | no, open it in a browser |
| Server | `/healthz`: the program runs | it is the one that asks |
| Postgres | `pg_isready` | a query, and the vector table |
| Graph | a query | a query |
| File store | `/health` | the evidence bucket is there |
| Job runner | `/health` | `/health` |
| Ledger | `/health`: its own database answers too | the same |
| Ledger database | `pg_isready` | through the ledger |
| Name reader | `/readyz`: its models are loaded | the same |
| Face and document service | `/healthz`: the program runs | the same |
| Virus scanner | not part of this repository | `PING`, only if `CLAMAV_HOST` is set |

`unhealthy` does not restart a container by itself; only a program that ends is started again.

## Numbers

`GET /metrics` gives them in the Prometheus format. **Only a signed-in administrator can read it**, and in the private
installation the server's port is not published. A collector cannot read it yet: that needs a decision on how it signs in.
Until then use `ops:status`, which prints the same counts.

| Name | Meaning | Look when |
|---|---|---|
| `crimenet_work{what="job_overdue_seconds"}` | Age of the oldest job that should have started | above 900 |
| `crimenet_work{what="job_not_sent"}` | Jobs not handed over, by state | `FAILED` above 0: nothing tries those again |
| `crimenet_work{what="file_reading"}` | Files by reading state | `FAILED` grows |
| `crimenet_work{what="file_scan"}` | Files by scan state | waiting files grow, any infected file |
| `crimenet_work{what="file_ledger"}` | Files by ledger state | files without an entry do not go down within an hour |
| `crimenet_work{what="alert_open"}` | Open security alerts by severity | above 0 |
| `crimenet_work_known` | 0: the counts could not be made | 0 |
| `audit_chain_verification_status` | 1 sound, 0 not, -1 not checked since the start | 0, at once |
| `http_request_duration_seconds` | Time and status code by route pattern | many codes from 500 |

No number carries a case, a name, a file name or an address with an id. `server/ops/grafana` has a dashboard and alert
rules for these names. They have not been loaded into a running Grafana or Prometheus.

## Logs

`docker compose ... logs <service>`. They hold ids of cases and officers, so treat them like case data. How long they are
kept, and where, is for the operator: Docker deletes the oldest ones when its limit is reached.
