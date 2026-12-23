import type { Request, Response } from 'express';
import { z } from 'zod';
import { AppResponse } from '../types/app-response.js';
import { searchCaseNarrative } from '../vector-search/narrative-vector.service.js';
import { maskForCase } from '../sensitive/protected-text.js';

const semanticSearchQuerySchema = z.object({
  caseId: z.string().cuid('Valid caseId is required'),
  query: z.string().min(1, 'Query is required').max(500, 'Query must be <= 500 chars'),
});

/**
 * GET /api/semantic-search?caseId=...&query=...
 */
export async function handleSemanticSearch(req: Request, res: Response): Promise<void> {
  const { caseId, query } = semanticSearchQuerySchema.parse(req.query);

  const results = await searchCaseNarrative(caseId, { retrievalQuery: query, rerankQuery: query }, 10);

  AppResponse.ok(res, 'Semantic search completed.', await maskForCase(caseId, results));
}
