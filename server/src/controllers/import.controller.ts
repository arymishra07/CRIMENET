/** Taking the rows of a table into a case: look first, then import. */
import type { Request, Response } from 'express';
import { commitImport, previewImport } from '../importers/import.service.js';
import type { ImportProfileDef } from '../importers/types.js';
import { AppError } from '../types/app-error.js';
import { AppResponse } from '../types/app-response.js';
import { asyncHandler } from '../utils/async-handler.js';
import { importCommitBodySchema, importPreviewBodySchema } from '../validations/import.validation.js';

export const importPreviewController = asyncHandler(async (req: Request, res: Response) => {
  const id = req.params.id as string;
  if (!id) throw AppError.badRequest(400, 'id is required');
  const { mapping, profile, sourceType, country, ...choices } = importPreviewBodySchema.parse(req.body ?? {});
  AppResponse.ok(res, 'Success', await previewImport(id, mapping, profile as ImportProfileDef | undefined, sourceType, country, choices));
});

export const importCommitController = asyncHandler(async (req: Request, res: Response) => {
  const id = req.params.id as string;
  if (!id) throw AppError.badRequest(400, 'id is required');
  const requesterId = (req.session?.user as { id?: string } | undefined)?.id;
  if (!requesterId) throw AppError.unauthorized(401, 'Sign in again to import this file');
  const { mapping, holderAccountId, ...options } = importCommitBodySchema.parse(req.body ?? {});
  AppResponse.ok(res, 'Success', await commitImport(id, mapping, null, requesterId, holderAccountId, options));
});
