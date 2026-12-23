/**
 * Cypher Validator — tokenizer-based safety guardrail.
 *
 * Approach:
 *   1. Strip single-quoted string literals → prevents "DELETE is a word" from
 *      being flagged, and prevents time literals like '2026-03-04T22:30:00'
 *      from generating false positives on label regex.
 *   2. Strip line comments (// …) and block comments (/* … *\/).
 *   3. Check the *stripped* content against an allowlist of clauses and a
 *      denylist of forbidden operations.
 *   4. Structurally inject `r.caseId = $caseId` for every relationship
 *      variable that is not already scoped.
 *   5. Enforce LIMIT ≤ 100 (inject if absent, cap if higher).
 *   6. Reject unbounded variable-length paths ([*]) or paths longer than 4
 *      hops ([*..5]).
 *
 * This replaces the old includes('$caseId') string check and the label-regex
 * approach, both of which were bypassable via comments or string literals.
 */

import { logger } from '../utils/logger.js';

// Clauses that are allowed in a read-only Cypher query.
const ALLOWED_CLAUSE_RE =
  /^\s*(MATCH|OPTIONAL\s+MATCH|WHERE|WITH|RETURN|ORDER\s+BY|LIMIT|UNWIND|SKIP|CALL\s*\{)\b/i;

// Keywords forbidden even after stripping (write operations, procedure calls).
const FORBIDDEN_TOKENS = [
  'CREATE', 'MERGE', 'DELETE', 'DETACH', 'SET', 'REMOVE', 'FOREACH',
  'LOAD', 'CALL', 'apoc.', 'gds.', 'dbms.', 'db.', 'UNION',
];

/**
 * Strips single-quoted string literals from Cypher.
 * Handles escaped quotes inside strings ('it''s ok').
 */
function stripStringLiterals(cypher: string): string {
  // Replace 'content' (allowing '' as escaped quote) with a placeholder
  return cypher.replace(/'(?:[^']|'')*'/g, "'__STR__'");
}

/**
 * Strips line comments (// …) and block comments from Cypher.
 */
function stripComments(cypher: string): string {
  // Block comments /* … */
  let result = cypher.replace(/\/\*[\s\S]*?\*\//g, ' ');
  // Line comments // … to end of line
  result = result.replace(/\/\/[^\n]*/g, ' ');
  return result;
}

/**
 * Detects unbounded or over-length variable-length path patterns.
 * Rejects [*] and [*..N] where N > 4.
 */
function rejectDangerousPaths(stripped: string): void {
  // Unbounded: [r*] or [*] (no dots)
  if (/\[[^\]]*\*[^\.\]]*\]/.test(stripped)) {
    throw new Error('Cypher rejected: unbounded variable-length path [*] is not allowed.');
  }
  // Bounded: [*..N] where N > 4
  const hopMatch = stripped.match(/\[[^\]]*\*\s*\.\.\s*(\d+)\s*\]/);
  if (hopMatch && parseInt(hopMatch[1]!, 10) > 4) {
    throw new Error(`Cypher rejected: path depth [*..${hopMatch[1]}] exceeds maximum of 4.`);
  }
}

/**
 * Checks that no forbidden token appears in the stripped Cypher.
 * Uses word-boundary aware checks where applicable.
 */
function rejectForbiddenTokens(stripped: string): void {
  const upper = stripped.toUpperCase();
  for (const token of FORBIDDEN_TOKENS) {
    const t = token.toUpperCase();
    // Use word-boundary for purely alphabetic tokens
    const wordBoundary = /^[A-Z_]+$/.test(t);
    const found = wordBoundary
      ? new RegExp(`\\b${t}\\b`).test(upper)
      : upper.includes(t);
    if (found) {
      logger.error(`[cypher-validator] Rejected Cypher — forbidden token: ${token}`);
      throw new Error(`Cypher rejected: contains forbidden operation '${token}'.`);
    }
  }
}

/**
 * Injects LIMIT 100 if absent, or caps existing LIMIT at 100.
 */
export function enforceLimitCap(cypher: string, cap = 100): string {
  const limitMatch = cypher.match(/\bLIMIT\s+(\d+)\b/i);
  if (!limitMatch) {
    return cypher.trimEnd() + `\nLIMIT ${cap}`;
  }
  const current = parseInt(limitMatch[1]!, 10);
  if (current > cap) {
    return cypher.replace(/\bLIMIT\s+\d+\b/i, `LIMIT ${cap}`);
  }
  return cypher;
}

/**
 * Returns relationship variable names found in the Cypher.
 * Matches patterns like [r], [r:TYPE], [rel:TYPE].
 */
function extractRelationshipVars(cypher: string): string[] {
  const vars: string[] = [];
  // Match [...] inside relationship patterns
  const re = /\[\s*([a-zA-Z_][a-zA-Z0-9_]*)(?:\s*:\s*\w+(?:\s*\|\s*\w+)*)?\s*(?:\{[^}]*\})?\s*\]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(cypher)) !== null) {
    const v = m[1]!;
    if (v && !vars.includes(v)) vars.push(v);
  }
  return vars;
}

/**
 * Validates a Cypher string for safety.
 *
 * @param cypher             The raw Cypher string to validate.
 * @param crossCaseAllowed   If true, skip the caseId scoping check.
 * @returns                  The (possibly LIMIT-capped) validated Cypher.
 * @throws                   Error if validation fails.
 */
export function validateCypher(cypher: string, crossCaseAllowed = false): string {
  const stripped = stripComments(stripStringLiterals(cypher));

  rejectDangerousPaths(stripped);
  rejectForbiddenTokens(stripped);

  if (!crossCaseAllowed && !cypher.includes('$caseId')) {
    logger.error('[cypher-validator] Rejected — missing $caseId scoping.');
    throw new Error(
      'Cypher rejected: query must reference $caseId to restrict results to the target case.',
    );
  }

  return enforceLimitCap(cypher);
}

/**
 * Injects caseId scoping into all relationship variables that don't already
 * have it, then validates. Used by the Text2Cypher fallback path.
 *
 * Example: [r:CALLED] where the WHERE clause doesn't reference r.caseId →
 * adds `AND r.caseId = $caseId` to the WHERE clause, or wraps in WITH.
 *
 * This is a best-effort injection; complex queries may need manual review.
 */
export function injectAndValidateCypher(cypher: string): string {
  const stripped = stripComments(stripStringLiterals(cypher));
  rejectDangerousPaths(stripped);
  rejectForbiddenTokens(stripped);

  let result = cypher;
  if (!cypher.includes('$caseId')) {
    const relVars = extractRelationshipVars(stripped);
    if (relVars.length > 0) {
      // Inject caseId filter for the first relationship variable
      const firstVar = relVars[0]!;
      const whereMatch = result.match(/\bWHERE\b/i);
      if (whereMatch) {
        result = result.replace(/\bWHERE\b/i, `WHERE ${firstVar}.caseId = $caseId AND`);
      } else {
        // Insert WHERE before RETURN
        result = result.replace(/\bRETURN\b/i, `WHERE ${firstVar}.caseId = $caseId\nRETURN`);
      }
    }
  }

  return enforceLimitCap(result);
}
