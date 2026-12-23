# CDR Analysis Suite

The CDR (Call Detail Record) Analysis suite provides 12 distinct analytics tools for investigators, all powered by raw SQL queries running over PostgreSQL's append-only `call_record` and `cell_tower` tables.

## Data Ingestion & Enrichment

CDR files are imported via standard CSV ingestion (handled through `P11`). As data is ingested, standard enrichment fields (e.g., `callType`, `direction`, `imei`, `imsi`, `roamingCircle`) are extracted and populated.

Towers (`CellTower`) are loaded separately via the Operator CSVs through `POST /api/cases/:caseId/cdr/towers/import`. They are resolved against CDR rows asynchronously.

## Security & Privacy Invariants

1. **Warrants**: The `towerDump` endpoint requires an explicit `TOWER_DUMP` warrant.
2. **Auditing**: Every run of a CDR tool is audited with either `CDR_QUERY` or `TOWER_DUMP` in the audit log, alongside the precise query parameters.
3. **Inference Label**: Cell towers provide a COVERAGE AREA, which is a sector wedge projecting from a point. They do *not* pinpoint a target's exact GPS location. Therefore, any location-based result strictly embeds an `INFERENCE` warning.

## Analyses Provided

1. **commonNumbers**: Finds numbers contacted by $\ge 2$ targets.
2. **topContacts**: Shows frequency, total duration, and night-call ratios (22:00-06:00 IST).
3. **firstLastContact**: Basic timeline bounding between two numbers.
4. **imeiImsiMap**: Identifies SIM swaps (same IMEI, multiple IMSIs) and handset swaps (same number, multiple IMEIs). Computes a location-continuity score.
5. **towerDump**: Returns the list of numbers present in the coverage area of specific cell towers within a time window. Requires `TOWER_DUMP` warrant.
6. **locationTrail**: Reconstructs movement trails using DBSCAN clustering to group nearby towers into "places", identifying dwell times.
7. **conferenceCalls**: Identifies when a target makes/receives calls to $\ge 2$ unique numbers within a narrow sliding window (proxy for conference bridging or coordination).
8. **followUpCalls**: Identifies $A \rightarrow B \rightarrow C$ chains within $N$ minutes, common in cut-out communication.
9. **activityHeatmap**: $24 \times 7$ grid of call volumes.
10. **burstDetection**: SQL-backed sliding window burst detector to flag unusually high call volumes.
11. **roamingPeriods**: Identifies when a target steps outside their home telecom circle.
12. **smsAnalysis**: Detailed SMS pattern breakdowns.

## The calls themselves

- `GET /api/cases/:caseId/cdr/calls`: filter by number, second number, way, kind, time, night, circle and tower; sorted, in pages of at most 200. Each line names its file and row.
- `GET /api/cases/:caseId/cdr/calls/download`: the same choice as CSV, at most 10,000 lines.
- Right: `cdr:read`. A tower without a number is refused, because that is a tower dump and needs a warrant. The tower of a call is given only when a number is asked for.
- Protected numbers are masked here. The analyses above do not mask them yet.

`topContacts` counts calls made and calls received apart.

## Performance

- Each query operates under a strict PostgreSQL `statement_timeout` (default 10s).
- Query outputs are capped at 10,000 rows. Exceeding this limit sets `truncated: true`.
- Heavy analyses rely on composite B-Tree indexes and a BRIN index on `occurredAt`.
