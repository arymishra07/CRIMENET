# Jobs do not go on

`bun run ops:status` (see [monitoring.md](monitoring.md)) shows `job_overdue_seconds` growing, or `job_not_sent FAILED`
above 0.

1. Is `inngest` at `ok` in the same output? If not: `docker compose ... logs --tail 100 inngest`, then restart that service.
2. Is one of `ner`, `documents`, `face` or `virus_scanner` not `ok`? Its files wait or fail. Bring it back first.
3. A job that could not be handed over is tried six times in about five minutes and is then `FAILED`. **Nothing tries it
   after that.** Look for "Outbox emit failed" in the server's log. A job that reads a file is replaced by step 4.
4. A file that stays at `PROCESSING` after everything is well has lost its job, for example by a restore. An officer who may
   upload to the case can start it again: `POST /api/evidence/<id>/reprocess`. There is no button for it.

Restarting the server or `inngest` loses no evidence: files are stored before a job is made.
