# Data flow and STRIDE

What runs today. In the stack for one computer both ports listen on `127.0.0.1` and nothing is encrypted on the way. In
`docker-compose.private.yml` the network of the services is closed to the outside, and a TLS proxy of the agency stands in front.

```mermaid
flowchart TD
    Officer -->|"HTTPS, only with the agency's proxy"| Web[Web app]
    Web -->|HTTP| Server
    Server --> DB[(Postgres with pgvector)]
    Server --> Graph[(Neo4j)]
    Server -->|S3 API| Files[(Object store)]
    Jobs[Job runner, Inngest] --> Server
    Server -->|service key| Ledger[Ledger service]
    Ledger --> LedgerDB[(Its own Postgres)]
    Server -->|service key| Python[Documents, names, faces]
    Server -.->|only named hosts, off by default| Outside[Language model]
```

| Threat | What stands against it | What is open |
|---|---|---|
| Spoofing | Sign-in through an identity provider by invitation only, a second factor, sessions that end | The services know each other by one shared key, not by certificates |
| Tampering | Hashes of every file, a hash chain over the audit rows, entries on the ledger, a recorder for changes made past the program (`--recorder`) | In the stack for one computer the server uses the owner's account of the database |
| Repudiation | Every read and change of case data is an audit row | The row of a read is written after the answer has been sent |
| Information disclosure | Rights by case, masked numbers, one checked way out to the internet | See the table of gaps in `docs/implementation/M19.md` |
| Denial of service | Limits on requests, uploads, file size and pages | One of each service: if one stops, its work waits |
| Elevation of privilege | A test fails when a route has no permission; dangerous actions ask for a fresh second factor | No test by outside experts |
