# Security & Audit Center (Task U6)

The Security & Audit Center provides a highly trusted "operations console" interface for inspecting the system's immutability, data access, and anomaly alerts.

## Key Features
1. **Chain Integrity Overview**: Uses `GET /api/audit/stats` and `GET /api/audit/verify` to demonstrate the cryptographic ledger (last sequence, external checkpoint, verification capability).
2. **Audit Explorer**: Extensive virtualised log view (`@tanstack/react-virtual` + `react-table`) streaming data via SSE (`GET /api/audit/tail`). Allows detailed investigation with before/after diffs and payload hashing verification.
3. **Activity Views**: Includes visualisations such as heatmaps and user swimlanes via Recharts for temporal/contextual access patterns.
4. **Insider Inbox (X3)**: Consumes `GET /api/insider/alerts` to surface system-level insider threat anomalies.
5. **Approvals Inbox (X1)**: Supervisorial dashboard for handling `GET /api/access-requests` with explicit SLAs, urgency coloring, and break-glass reviews.
6. **Outside changes**: Files and rows that were changed directly in the file store or the database, with the account that is recorded for it, and whether such changes are recorded right now (`GET /api/direct-access/state`, `/changes`). See `direct-access.md`.
7. **Ledger Explorer**: Connects to the microservice ledger `/api/ledger/tx-history` for cryptographic proofs and chain tracking.

## Technical Notes
- Follows the hard 500-lines-per-file limit per `AGENTS.md`.
- Implements strict RBAC UI isolation (e.g. `AUDIT_LOGGER` cannot see case content).
- No console logs containing PII/user data.
- Built without faking logic; strictly integrated with P06, P10, X1, X2, and X3 server capabilities.
