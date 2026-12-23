# Architecture

What talks to what, on one computer. What each service does and how to start the optional ones is in the [README](../README.md); why it
is built this way is in [fix/DESIGN.md](fix/DESIGN.md) and [fix/DECISIONS.md](fix/DECISIONS.md).

```mermaid
graph TD
    Web[Web app, Next.js] -->|API| Server[Server, Bun and Express]
    Server --> Postgres[(Postgres with pgvector)]
    Server --> Neo4j[(Neo4j, link chart)]
    Server --> Files[(Object store, S3 API)]
    Jobs[Inngest, job runner] -->|runs the steps of a job| Server
    Server --> Documents[Document service: PDF, scans, recordings]
    Server -.->|optional| Names[Name service]
    Server -.->|optional| Faces[Face service]
    Server --> Ledger[Ledger service, hash chain]
    Ledger --> LedgerDB[(Its own Postgres)]
    Server -.->|only if configured| Model[Language model]
```

Postgres is the record. The link chart in Neo4j is built from it and can be built again. Files are kept unchanged; everything read from
them is stored apart, with the place in the file it came from.
