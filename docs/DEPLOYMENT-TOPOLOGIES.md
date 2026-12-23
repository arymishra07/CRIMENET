# Deployment Topologies

This document outlines the various deployment topologies supported by CrimeNet, ensuring it can operate in a wide range of environments from cloud development to fully air-gapped on-premise installations.

## A. Cloud Dev (OpenAI + Pinecone)
This topology is intended for rapid development and testing using managed cloud services.
- **LLM**: OpenAI (`gpt-4o-mini`, `gpt-4o`) via `https://api.openai.com/v1`.
- **Vector Database**: Pinecone managed service.
- **Graph Database**: Neo4j Community (Docker).
- **Relational DB**: Postgres 17 (Docker).
- **Environment**:
  - `EGRESS_MODE=open`
  - `LLM_API_KEY=<openai-key>`
  - `VECTOR_STORE=pinecone`
  - `PINECONE_API_KEY=<pinecone-key>`
  - `EXTERNAL_PROVIDER_ALLOWED_CLASSIFICATIONS=ROUTINE` (left out, nothing is sent to either)

## B. India-Hosted VPC (Restricted Egress)
This topology uses managed services but restricts outbound connections to specific allowlisted providers, ensuring data stays within permitted boundaries.
- **LLM**: Azure OpenAI or local LLM hosted within the India region.
- **Vector Database**: `pgvector` or local Qdrant within the VPC. Pinecone does not have an India region natively available for all tiers, so local hosting is preferred.
- **Storage**: AWS S3 (ap-south-1) or Cloudflare R2.
- **Environment**:
  - `EGRESS_MODE=restricted`
  - `VECTOR_STORE=pgvector`
  - `LLM_BASE_URL=<india-region-endpoint>`
  - `EXTERNAL_PROVIDER_ALLOWED_CLASSIFICATIONS=ROUTINE`
  - `IN_BOUNDARY_HOSTS=<own hosts that may read every case>`

## C. On-Premise / Air-Gapped (Fully Isolated)
This topology is designed for government deployments handling sensitive case data where zero internet egress is permitted. All services run locally on physical hardware or a tightly controlled private cloud.
- **LLM / Embeddings**: vLLM or Ollama serving open weights (e.g., Llama-3, bge-m3) on local GPUs.
- **Vector Database**: `pgvector` inside the Postgres container.
- **Storage**: any S3-compatible store on own hardware. Both Compose files start `versitygw`.
- **Timestamp Authority**: none; the code for RFC 3161 exists and nothing calls it.
- **Environment**:
  - `EGRESS_MODE=airgapped`
  - `VECTOR_STORE=pgvector`
  - `LLM_BASE_URL=http://<local-vllm>:8000/v1`
  - `EMBEDDING_BASE_URL=http://<local-vllm>:8000/v1`
  - `S3_ENDPOINT=http://<local-store>:<port>`
  - `EXTERNAL_PROVIDER_ALLOWED_CLASSIFICATIONS=NONE`
  - `IN_BOUNDARY_HOSTS=<local-vllm>,<local-store>,<database>,<graph>,...`

## Agency profile: no case data leaves the network
`docker-compose.private.yml` with `DEPLOYMENT_PROFILE=private` sets this profile up and refuses to start when it is
incomplete: [README-DEPLOY.md](../README-DEPLOY.md), "Private installation". The rules below apply to it.

`EXTERNAL_PROVIDER_ALLOWED_CLASSIFICATIONS=NONE` is the default. It also applies when the setting is missing. A
value the server does not know stops it from starting.

- Every host that is given case data must be named in `IN_BOUNDARY_HOSTS`: models, database, graph, file store,
  virus scanner, job runner, ledger and the three extraction services. Only `localhost` needs no entry. A private
  address or a short name is not enough. `docker-compose.yml` already names its own services; put yours in `.env`.
- The server does not start while one of its services is on a host that is not named. The message gives the setting.
- A name with a dot covers the names below it: `police.example` also approves `llm.police.example`. Do not enter a
  suffix that others share, such as `gov.in`.
- Moving to `NONE` does not remove what was sent before. Delete an old Pinecone index at the provider.

### What the network must do
CrimeNet refuses its own requests. It cannot stop other software on the same machine, and a network rule is needed
as the second lock:

- [ ] Put the stack on a network of its own and refuse all outgoing traffic, except to the named hosts and ports.
- [ ] Use a name server that answers for inside names only. An approved name must not lead to an outside address.
- [ ] Leave `HTTP_PROXY` and `HTTPS_PROXY` unset, or point them at a proxy you run with the same list.
- [ ] `ner-service` downloads its models at first start. Fill its cache first, then set `HF_HUB_OFFLINE=1`.
- [ ] `document-analysis-service` reads its own `S3_ENDPOINT`, which the server does not check. Give both the same.
- [ ] From inside each container, try to reach an outside address and keep the refusal as evidence.

**Not observed:** no firewall, outgoing rule, name server or proxy was seen or tested while this was written. The
tests cover the requests made by the server and the web app only.

### CERT-In Compliance Checklist (For Topologies B & C)
- [ ] **ICT Logs**: Must be kept for a rolling 180 days within Indian jurisdiction.
- [ ] **Time Synchronization**: Clocks must be synced to NIC or NPL time servers (NTP) to ensure timestamp integrity.
- [ ] **Egress Control**: Run the application self-check at startup to ensure no external dependencies are inadvertently active. Ensure `EGRESS_MODE=airgapped` or `restricted`.

### Hardware Sizing Hints (Air-Gapped)
- **Database**: 16 Core CPU, 64GB RAM, SSD (NVMe preferred for fast vector search).
- **LLM/Embeddings Node**: 2x NVIDIA A100 (80GB) or equivalent for running 70B models and embedding models with high throughput.
- **Application Servers**: 8 Core CPU, 16GB RAM for Bun + Express services.
