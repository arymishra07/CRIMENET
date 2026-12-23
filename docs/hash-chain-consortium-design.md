# CrimeNet Hash-Chain Consortium Design

## Overview
A four-org Hyperledger Fabric network designed to provide immutable audit trails and cryptographically enforced access control (warrants) across jurisdictions.

## Organizations
1. **PoliceOrg**: Submits digital evidence hashes and requests warrants.
2. **BankOrg**: Anchors financial transaction ledgers; grants bulk financial access only upon valid Warrant verification.
3. **TelecomOrg**: Anchors call detail records (CDRs); enforces warrant checks for call burst and link prediction queries.
4. **IntelOrg**: Read-only observer and auditor of network activity. Consolidates cross-org entity resolution but relies on consensus.

## Network Topology
- **Orderer Node**: Raft consensus (1 node for dev, 3 for prod).
- **Peers**: 1 peer per org (e.g., `peer0.police.crimenet.network`).
- **Certificate Authorities (CA)**: 1 per org.
- **Channels**: `crimenet-channel` (global shared channel).

## Smart Contracts (Chaincode)
The `evidence-ledger` chaincode exposes the following transactions:
- `AnchorEvidenceHash(resourceType, resourceId, hash)`: Submits a SHA-256 hash. Endorsed by at least 2 orgs.
- `VerifyEvidenceHash(resourceType, resourceId, hash)`: Evaluates matching hashes.
- `LogAuditAnchor(auditEvent)`: Commits critical system actions to the ledger.
- `GrantWarrantAccess(caseId, resource, grantedToId, warrantHash)`: Records a court-issued warrant.
- `VerifyWarrant(caseId, resource, userId)`: Evaluates if a user currently has an unexpired warrant for restricted actions.

## Dev Trade-off Implementation
> **Explicit Scope Trade-off**: Provisioning a stable 4-org Fabric dev network with `cryptogen` and `configtxgen` is extremely heavy and prone to CI/CD flakiness during hackathons. We are falling back to a functional **Node.js Mock Ledger Service** backed by append-only Postgres tables (`LedgerAnchor` and `WarrantAccess`). This preserves the exact application architecture (REST boundary via `ledger-client.service.ts`, separate microservice simulating block generation) and proves the end-to-end functionality (hash anchoring, tamper detection, and warrant gating) without the heavy Docker/Fabric overhead.

