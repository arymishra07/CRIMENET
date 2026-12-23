# Agent Architecture

The CrimeNet NL Query Agent provides a natural language interface to the knowledge graph, allowing investigators to ask questions and propose graph mutations.

## Architecture

The agent is built using LangGraph and LangChain, implementing a state machine that guards against unsafe operations.

### Tools-First Approach
Instead of generating free-form Cypher for read operations (which is susceptible to prompt injection), the agent relies on parameterized, case-scoped Zod tools:
- `findPerson`, `getProfile`
- `neighbors`, `commonContacts`, `pathBetween`, `callsBetween`, `moneyFlow`
- `timeline`, `topContacts`, `communityOf`, `centralityTop`

These tools ensure that all searches are strictly scoped to the user's authorized `caseId`.

### Fallback Text2Cypher
When `AGENT_FREE_CYPHER=true` is set, the agent can fall back to generating Cypher using the `generateCypher` node. To maintain safety:
- It uses a tokenizer-based validator (`cypher-validator.ts`) that strips comments and strings to accurately detect and reject forbidden keywords (e.g., `CREATE`, `MERGE`, `CALL apoc.`).
- It automatically injects `WHERE r.caseId = $caseId` into relationship patterns to enforce case scoping.
- It bounds `LIMIT` to 100.
- It rejects unbounded variable-length paths (e.g. `[*]`) and limits path length to 4 hops.

### Entity Grounding
Entities mentioned in the prompt are automatically resolved using the Python NER service (`extractEntities`) and verified against the Postgres graph database to find their exact IDs. This prevents hallucinations and ensures all operations reference valid nodes.

### Checkpointing (Durable Approvals)
LangGraph state is checkpointed using `PrismaCheckpointer` (backed by Postgres `chatThread`).
This replaces the fragile `MemorySaver`:
- Threads survive process restarts.
- Long-running write approvals can be safely paused and resumed.
- Thread ownership is enforced (only the submitter can resume).
- An Inngest cron (`cleanup-expired-threads.ts`) runs daily to clear stale thread checkpoints.

### Security Invariants
- **Thread Ownership**: Checkpointer stores `userId`. Resuming an approval requires the caller to match the thread's submitter.
- **Write Approval Scope**: Even if an LLM is tricked into proposing an edge between nodes in different cases, `validateProposal` asserts that both nodes exist in the current `caseId`.
- **Cypher Validation**: AST/Tokenizer validation prevents indirect prompt injection in the fallback mode.
