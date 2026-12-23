# Tabular Importers (v2)

This directory (`server/src/importers/`) handles CDRs and Bank Statements.

## Features
- **Profiles**: Configurable JSON profiles match source headers to normal schemas.
- **Normalisation**: Dates via `luxon`, amounts via `decimal.js`, phones via `libphonenumber-js`.
- **Deduplication**: `rawRowHash` guarantees idempotency.
- **Preview & Commit**: `POST /:id/import/preview` reads 20 rows, infers format, returns mapping UI state. `POST /:id/import/commit` executes streaming writes in 5k chunks.
- **Memory Safety**: Streaming readers (`csv-parse`, `exceljs` iterators).

## Adding Profiles & Test Fixtures
Real files from operators/banks contain PII and proprietary structures. **Do NOT check them into the repo.**

1. Drop the raw file into `server/test/fixtures/private/` (this folder is `.gitignore`d).
2. Write a JSON profile in `server/src/importers/profiles/` (or run it via UI and save it).
3. If writing a custom narration parser, add unit tests using anonymised rows in `bank.importer.test.ts`.

## Formats Handled
- CSV/TSV/Pipe
- Excel (XLSX)
- UTF-8, Windows-1252 (auto-detected via `chardet`)
- DD/MM vs MM/DD ambiguity inferred from data
- Lakh amounts (1,25,000.00)
