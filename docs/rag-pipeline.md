# Agentic RAG Pipeline Architecture

CrimeNet utilizes a LangGraph-orchestrated natural language pipeline for investigating cases, featuring Corrective RAG (CRAG) grading, Hypothetical Document Embeddings (HyDE), and conversational memory.

## DEVIATION FROM SPEC: Moving Beyond Single-Shot

The original Natural Language Query design utilized a linear, single-shot chain (`server/src/nl-query/cypher-generator.service.ts`). 

**Why we deviated and rebuilt this:**
1. **No Error Recovery:** If the LLM hallucinated invalid Cypher syntax, or if the vector search returned irrelevant case narratives, the single-shot chain would blindly fail or return a confident-looking wrong answer. In a policing tool whose output feeds real investigations, a silent failure on bad context is a critical danger.
2. **No Turn-to-Turn Memory:** Multi-turn investigation (e.g., asking "who else was involved?" referring to a previous result) was impossible because the legacy chain maintained no session state across turns.

The new architecture replaces this with a self-correcting state machine that can grade its own context, rewrite queries, and retry failed database executions.

## Pipeline Stages

The pipeline is orchestrated as a state machine in **`server/src/nl-query/query-graph.service.ts`**. It executes through the following bounded steps:

### 1. Memory Context (`server/src/nl-query/memory.service.ts`)
Queries the mem0 platform for both short-term thread history (recent conversation turns) and distilled long-term facts about the specific case. This context is injected directly into the prompt to enable conversational continuity across multiple queries.

### 2. HyDE Retrieval (`server/src/nl-query/hyde.service.ts`)
Instead of embedding the investigator's raw (often terse) question directly, we first ask an LLM to generate a hypothetical 2-4 sentence case narrative that *would* answer the question, and embed that instead. This dramatically improves vector similarity matching against the actual case documents.

### 3. Corrective RAG Grading (`server/src/nl-query/corrective-rag.service.ts`)
Retrieved Pinecone vectors are graded by the LLM (`CORRECT`, `AMBIGUOUS`, `INCORRECT`). If the context is `AMBIGUOUS`, the orchestrator performs a single, bounded rewrite of the query and retries retrieval. If it's `INCORRECT`, the context is dropped completely rather than misleading the downstream query generation.

### 4. Cypher Generation & Execution Loop (`server/src/nl-query/query-graph.service.ts`)
The LLM generates a read-only Cypher query using the Neo4j schema, memory, and graded context. If the query execution throws a syntax or driver error, the graph dynamically loops back to the generation step—feeding the *exact error message* back to the LLM so it can self-correct, bounded to a maximum of two retries to prevent infinite looping.


## Write Proposals & Human-in-the-Loop Mutations

The agentic pipeline also supports proposing graph mutations (e.g., linking a suspect to evidence, or noting a relationship between two individuals) directly from the natural language interface or uploaded multimodal attachments.

### Why interrupt() over a Custom Approval Queue?

When the LLM decides a write mutation is necessary, it invokes a tool that halts the LangGraph workflow using LangGraph's native `interrupt()` mechanism. 
We chose this over building a custom "pending approvals" database queue for three reasons:
1. **Orchestration Simplicity:** The framework inherently tracks the workflow state.
2. **Context Preservation:** Resuming the graph via `Command(resume)` naturally continues the exact conversational turn that was paused, with the LLM fully aware of the approval result.
3. **Synchronous UX:** The chat UI simply polls or awaits the resumed thread state without needing a separate side-channel for approval notifications.

**⚠️ KNOWN PRODUCTION GAP - MemorySaver Checkpointer:** 
Currently, the LangGraph checkpointer backing the `interrupt()` mechanism is instantiated as an in-memory `MemorySaver`. This means that **pending write approvals will not survive a server restart**. If the Node.js server restarts while a proposal is awaiting human review, the thread state is destroyed and the user will not be able to approve or reject the action. Migrating to a durable checkpointer (e.g., PostgresSaver) is required before deploying this specific feature to a high-availability production environment.

### Read Path vs. Write Path: Security & Validation

The agentic pipeline treats Read operations and Write operations with entirely different security paradigms. A reader must not guess why they differ:

*   **The Read Path (Validated Free-form Cypher):** For natural language queries, the LLM generates free-form Cypher. This is safe because (a) the Neo4j session is strictly scoped to read-only transactions, meaning prompt-injected destructive commands (`DETACH DELETE`) will fail at the driver level, and (b) the pipeline employs entity-resolution grounding to ensure aliases are resolved correctly before executing the read.
*   **The Write Path (Fixed Hand-written Templates):** Write proposals **never** execute free-form Cypher generated by the LLM. The write executor (`server/src/nl-query/graph-write-executor.service.ts`) uses a narrow, discriminated union of strict proposal shapes (e.g., `LinkPersonToEvidence`). When a user approves a proposal, the backend routes the approval to a hardcoded, parameterized Cypher template written by our engineers. 
    *   *Why?* Mutating the graph is a high-risk operation. If we allowed the LLM to generate the mutation Cypher, an attacker could theoretically prompt-inject the LLM to generate a safe-looking description but a malicious Cypher payload. By using narrow shapes and fixed templates, the LLM is restricted to strictly picking *what* to link, but the *how* (the Cypher syntax) is heavily guarded by the system.

## CRITICAL SECURITY INVARIANT: Memory Isolation

Just like the Pinecone namespaces described in [`docs/vector-search-pinecone.md`](./vector-search-pinecone.md), our conversational memory **must not breach the case-level RBAC wall**.

Every mem0 memory call is strictly scoped per `(caseId, userId)` using `runId`+`userId`. **This is a non-negotiable security invariant, not an implementation detail.** If memory is not scoped tightly to the `caseId`, an investigator's conversational context from Case A could illegally bleed into their interactions on Case B.

Always reference the strict scoping helper and its explicit file-header warnings in `server/src/nl-query/memory.service.ts` before modifying any memory logic. Also review [`docs/rbac-policy.md`](./rbac-policy.md) for the overarching access-control model this pipeline respects, and [`docs/posthog-security.md`](./posthog-security.md) for the broader analytics/tracking hardening work.

## Feature Flagging & Rollback Strategy

The new agentic pipeline is gated behind the `RAG_PIPELINE_MODE` environment variable. 

- `RAG_PIPELINE_MODE=agentic`: Executes the new LangGraph pipeline.
- `RAG_PIPELINE_MODE=legacy`: Executes the original single-shot chain.

**Legacy remains the safe default.** If the agentic path misbehaves or experiences upstream latency, this environment variable functions as an instant rollback mechanism. To revert to the single-shot chain, set `RAG_PIPELINE_MODE=legacy` and redeploy — no code change needed.

## Opt-in Hybrid Search (Dense + Sparse)

By default, retrieval relies entirely on dense embeddings (`text-embedding-3-small`). However, CrimeNet queries often contain exact keyword lookups (like phone numbers, specific names, or vehicle plates) where dense vectors sometimes fall short.

To resolve this, the system supports an **opt-in Hybrid Search** mode combining dense vectors with sparse vectors (via Pinecone's hosted `pinecone-sparse-english-v0` model), fused natively by the Pinecone engine using a configurable alpha weight (`RAG_HYBRID_ALPHA`).

**Why is it off by default?**
Hybrid search requires a Pinecone index configured with the `dotproduct` metric. The default CrimeNet index uses `cosine` and Pinecone does not support changing an index's metric in-place. Enabling hybrid search requires creating a brand-new index and performing a complete data migration.

**How to migrate and enable:**
1. Create a new Pinecone index using the `dotproduct` metric.
2. Set `PINECONE_HYBRID_INDEX_NAME=<new-index-name>` in your `.env`.
3. Run the operator migration script to re-embed and upsert all existing case narratives:
   `bun run scripts/reindex-hybrid.ts`
4. Once the migration completes successfully, set `RAG_HYBRID_SEARCH_ENABLED=true` in your `.env` and restart the server.
