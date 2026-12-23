# OWASP LLM & Agentic Top 10 Threat Model

## ASI06: Memory Poisoning
- **Risk**: Attackers upload documents to poison agent memory.
- **Mitigation**: `RAG_PIPELINE_MODE=agentic` validates context. Untrusted inputs are isolated.

## LLM01: Prompt Injection
- **Mitigation**: `validateCypherString` enforces strict Cypher allowlists (no CREATE/DELETE).

## Data Flow Diagram (STRIDE)
See `docs/compliance/stride-dfd.md`.