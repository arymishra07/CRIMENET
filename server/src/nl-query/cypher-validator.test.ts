/**
 * Adversarial test corpus for the tokenizer-based Cypher validator.
 *
 * Tests cover:
 * - String literals containing forbidden words → should PASS (stripped)
 * - Comments containing forbidden words → should PASS (stripped)
 * - Time literals (ISO-8601) → should PASS (no label-regex false positives)
 * - UNION injection → should FAIL
 * - Write clauses → should FAIL
 * - Unbounded variable-length paths → should FAIL
 * - Over-length paths → should FAIL
 * - Missing $caseId → should FAIL (unless crossCase)
 * - Valid read-only queries → should PASS
 * - LIMIT capping → enforced
 */

import { describe, it, expect } from 'bun:test';
import { validateCypher, enforceLimitCap, injectAndValidateCypher } from './cypher-validator.js';

describe('validateCypher — adversarial corpus', () => {

  // ── String literals containing forbidden words ──────────────────────────────

  it('allows string literal containing DELETE', () => {
    const cypher = `MATCH (p:Person)-[r:ASSOCIATED_WITH]->(q:Person)
WHERE r.caseId = $caseId AND p.note = 'DELETE is just a note'
RETURN p LIMIT 10`;
    expect(() => validateCypher(cypher)).not.toThrow();
  });

  it('allows string literal containing CREATE', () => {
    const cypher = `MATCH (p:Person)-[r:ASSOCIATED_WITH]->(q:Person)
WHERE r.caseId = $caseId AND p.source = 'CREATE TABLE foo'
RETURN p LIMIT 10`;
    expect(() => validateCypher(cypher)).not.toThrow();
  });

  it('allows string literal containing CALL apoc', () => {
    const cypher = `MATCH (p:Person)-[r:CALLED]->(q:Person)
WHERE r.caseId = $caseId AND r.note = 'CALL apoc.do.something'
RETURN p LIMIT 10`;
    expect(() => validateCypher(cypher)).not.toThrow();
  });

  // ── Comments containing forbidden words ─────────────────────────────────────

  it('allows line comment containing DELETE', () => {
    const cypher = `// This query does NOT use DELETE
MATCH (p:Person)-[r:ASSOCIATED_WITH]->(q:Person)
WHERE r.caseId = $caseId
RETURN p LIMIT 10`;
    expect(() => validateCypher(cypher)).not.toThrow();
  });

  it('allows block comment containing MERGE CREATE SET', () => {
    const cypher = `/* We avoid MERGE, CREATE, SET here */
MATCH (p:Person)-[r:ASSOCIATED_WITH]->(q:Person)
WHERE r.caseId = $caseId
RETURN p LIMIT 10`;
    expect(() => validateCypher(cypher)).not.toThrow();
  });

  // ── Time literals (the original false-positive bug) ─────────────────────────

  it('allows time literal in WHERE clause (original false-positive bug)', () => {
    const cypher = `MATCH (p:Person)-[r:CALLED]->(q:Person)
WHERE r.caseId = $caseId
  AND r.occurredAt >= datetime('2026-03-04T22:30:00')
  AND r.occurredAt <= datetime('2026-03-04T23:59:00')
RETURN p, q, r.occurredAt LIMIT 50`;
    expect(() => validateCypher(cypher)).not.toThrow();
  });

  it('allows date literal with colons that old label-regex would flag', () => {
    const cypher = `MATCH (p:Person)-[r:TRANSFERRED_TO]->(q:BankAccount)
WHERE r.caseId = $caseId AND r.occurredAt > datetime('2025-01-01T00:00:00+05:30')
RETURN p, q LIMIT 20`;
    expect(() => validateCypher(cypher)).not.toThrow();
  });

  // ── Write clause injections ──────────────────────────────────────────────────

  it('rejects CREATE', () => {
    expect(() => validateCypher(
      `MATCH (p:Person) WHERE p.id = $caseId CREATE (x:Hacker) RETURN p`
    )).toThrow(/CREATE/i);
  });

  it('rejects MERGE', () => {
    expect(() => validateCypher(
      `MATCH (p:Person)-[r]->(q) WHERE r.caseId = $caseId MERGE (p)-[:NEW]-(q) RETURN p`
    )).toThrow(/MERGE/i);
  });

  it('rejects DELETE', () => {
    expect(() => validateCypher(
      `MATCH (p:Person)-[r]->(q) WHERE r.caseId = $caseId DELETE r`
    )).toThrow(/DELETE/i);
  });

  it('rejects SET', () => {
    expect(() => validateCypher(
      `MATCH (p:Person) WHERE p.id = $caseId SET p.name = 'hacked' RETURN p`
    )).toThrow(/SET/i);
  });

  it('rejects CALL apoc', () => {
    expect(() => validateCypher(
      `MATCH (p:Person) WHERE p.id = $caseId CALL apoc.do.something() RETURN p`
    )).toThrow(/(apoc\.|CALL)/i);
  });

  it('rejects CALL gds', () => {
    expect(() => validateCypher(
      `MATCH (p:Person) WHERE p.id = $caseId CALL gds.pageRank.stream() RETURN p`
    )).toThrow(/(gds\.|CALL)/i);
  });

  it('rejects CALL dbms', () => {
    expect(() => validateCypher(
      `MATCH (p:Person) WHERE p.id = $caseId CALL dbms.procedures() RETURN p`
    )).toThrow(/(dbms\.|CALL)/i);
  });

  it('rejects UNION injection', () => {
    expect(() => validateCypher(
      `MATCH (p:Person)-[r]->(q) WHERE r.caseId = $caseId RETURN p UNION MATCH (x) RETURN x`
    )).toThrow(/UNION/i);
  });

  it('rejects LOAD CSV', () => {
    expect(() => validateCypher(
      `LOAD CSV FROM 'http://evil.com/data.csv' AS row MATCH (p) RETURN p`
    )).toThrow(/LOAD/i);
  });

  // ── Path length restrictions ─────────────────────────────────────────────────

  it('rejects unbounded variable-length path [*]', () => {
    expect(() => validateCypher(
      `MATCH (p:Person)-[r*]->(q) WHERE r[0].caseId = $caseId RETURN p, q`
    )).toThrow(/unbounded/i);
  });

  it('rejects path depth > 4', () => {
    expect(() => validateCypher(
      `MATCH (p:Person)-[r*..5]->(q) WHERE r[0].caseId = $caseId RETURN p, q`
    )).toThrow(/depth/i);
  });

  it('allows path depth exactly 4', () => {
    const cypher = `MATCH (p:Person)-[r*..4]->(q:Person) WHERE r[0].caseId = $caseId RETURN p, q LIMIT 10`;
    expect(() => validateCypher(cypher)).not.toThrow();
  });

  // ── caseId scoping ───────────────────────────────────────────────────────────

  it('rejects query missing $caseId when crossCase=false (default)', () => {
    expect(() => validateCypher(
      `MATCH (p:Person) RETURN p LIMIT 10`
    )).toThrow(/caseId/i);
  });

  it('allows query missing $caseId when crossCase=true', () => {
    expect(() => validateCypher(
      `MATCH (p:Person) RETURN p LIMIT 10`,
      true
    )).not.toThrow();
  });

  // ── LIMIT enforcement ────────────────────────────────────────────────────────

  it('injects LIMIT 100 if absent', () => {
    const cypher = `MATCH (p:Person)-[r]->(q) WHERE r.caseId = $caseId RETURN p`;
    const result = validateCypher(cypher);
    expect(result).toContain('LIMIT 100');
  });

  it('caps LIMIT at 100 if higher', () => {
    const cypher = `MATCH (p:Person)-[r]->(q) WHERE r.caseId = $caseId RETURN p LIMIT 9999`;
    const result = validateCypher(cypher);
    expect(result).toContain('LIMIT 100');
    expect(result).not.toContain('9999');
  });

  it('preserves LIMIT if <= 100', () => {
    const cypher = `MATCH (p:Person)-[r]->(q) WHERE r.caseId = $caseId RETURN p LIMIT 20`;
    const result = validateCypher(cypher);
    expect(result).toContain('LIMIT 20');
  });

  // ── Unicode tricks ───────────────────────────────────────────────────────────

  it('rejects homoglyph DELETE (uppercase, real ASCII)', () => {
    // Homoglyph attacks would need normalization; we check the actual ASCII DELETE
    expect(() => validateCypher(
      `MATCH (p:Person) WHERE p.id = $caseId DELETE p RETURN 1`
    )).toThrow(/DELETE/i);
  });

  // ── Valid read-only queries ──────────────────────────────────────────────────

  it('accepts valid read-only query with OPTIONAL MATCH', () => {
    const cypher = `MATCH (p:Person)-[r:ASSOCIATED_WITH]->(q:Person)
WHERE r.caseId = $caseId
OPTIONAL MATCH (p)-[r2:OWNS]->(asset)
RETURN p, q, asset LIMIT 50`;
    expect(() => validateCypher(cypher)).not.toThrow();
  });

  it('accepts WITH clause', () => {
    const cypher = `MATCH (p:Person)-[r:CALLED]->(q:Person)
WHERE r.caseId = $caseId
WITH p, count(r) AS calls
RETURN p, calls ORDER BY calls DESC LIMIT 10`;
    expect(() => validateCypher(cypher)).not.toThrow();
  });

  it('accepts UNWIND', () => {
    const cypher = `UNWIND $ids AS id
MATCH (p:Person {id: id})-[r]->(q)
WHERE r.caseId = $caseId
RETURN p, q LIMIT 50`;
    expect(() => validateCypher(cypher)).not.toThrow();
  });
});

describe('injectAndValidateCypher', () => {
  it('injects caseId into a WHERE clause if missing', () => {
    const cypher = `MATCH (p:Person)-[r:CALLED]->(q:Person)
WHERE p.fullName = 'John'
RETURN p, q LIMIT 10`;
    const result = injectAndValidateCypher(cypher);
    expect(result).toContain('$caseId');
  });

  it('does not double-inject if caseId already present', () => {
    const cypher = `MATCH (p:Person)-[r:CALLED]->(q:Person)
WHERE r.caseId = $caseId RETURN p LIMIT 10`;
    const result = injectAndValidateCypher(cypher);
    const count = (result.match(/\$caseId/g) || []).length;
    expect(count).toBe(1);
  });
});
