# CrimeNet Graph Schema

This document outlines the node labels and edge types used in the Neo4j graph, confirming their 1:1 mapping to the Postgres tables that act as their source of truth. Nodes are global entities, whereas relationships are strictly case-scoped.

## Nodes

Global entities:
- `Person` (id)
- `Phone` (id)
- `Vehicle` (id)
- `Location` (id)
- `BankAccount` (id)

Plus case-specific nodes:
- `Case` (id)
- `Evidence` (id, caseId, type)

All labels have a unique constraint on their `id`.

A person who is protected in any case has a node with the words `Protected person` and no other names. Their phones, accounts and vehicles have `Protected number` in place of the number. The mark asks for a new projection of every case the person is in.

## Edges

All edges carry a `caseId`, `id`, `sourceEvidenceId`, `confidenceScore`, and `reliability`. They are indexed on both `id` and `caseId`.

| Graph Edge Type         | Postgres Table            | Source Node    | Target Node   |
|-------------------------|---------------------------|----------------|---------------|
| `CALLED`                | `CallRecord`              | `Phone`        | `Phone`       |
| `TRANSACTS`             | `Transaction`             | `BankAccount`  | `BankAccount` |
| `CO_OCCURRED_WITH`      | `CoOccurrence`            | `Person`       | `Person`      |
| `ASSOCIATED_WITH`       | `FamilyOrAssociate`       | `Person`       | `Person`      |
| `OWNS`                  | `Ownership`               | `Person`       | `Vehicle` / `Phone` / `BankAccount` / `Location` |
| `INVOLVED_IN`           | `PersonCase`              | `Person`       | `Case`        |
| `MENTIONED_IN`          | `PhysicalProximity` / ... | `Person`       | `Evidence`    |
| `PHYSICAL_PROXIMITY`    | `PhysicalProximity`       | `Person`       | `Location`    |

## Security and Case Scoping

**Important Note on Neo4j Community Edition:**
Neo4j Community Edition does not support Role-Based Access Control (RBAC) at the graph level. As a result, the database itself cannot natively restrict a user to only see nodes and relationships for a specific case.

To enforce security invariant #2 (Authorization uses the target resource's caseId):
- **All reads and writes must be scoped via Cypher.** Every relationship includes a `caseId` property. Case scoping is strictly enforced by applying a `WHERE r.caseId = $caseId` filter in our Cypher queries (and verified via the Outbox-projected case graph).
- **No direct Cypher queries from the client.** All reads must go through P16's typed tools or explicitly verified endpoints to prevent cross-case data leakage.
- **Enterprise Upgrade Path:** In the future, to achieve defense-in-depth, we recommend upgrading to Neo4j Enterprise Edition or an alternative graph engine (e.g., Memgraph Enterprise) which supports native property-level and label-level RBAC to complement our application-level case scoping.
