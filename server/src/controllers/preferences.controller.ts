import type { Request, Response } from 'express';
import { z } from 'zod';
import { AppResponse } from '../types/app-response.js';
import { sessionUser } from '../auth/session-user.js';
import prisma from '../lib/db.js';
import type { Prisma } from '../generated/prisma/client.js';

const preferencesSchema = z.object({
  outputFormat: z.string().optional(),
  language: z.string().optional(),
  defaultCaseScope: z.string().optional(),
});

const playbookSchema = z.object({
  name: z.string().min(1).max(200),
  steps: z.array(z.json()).max(200),
});

export class PreferencesController {
  static async getPreferences(req: Request, res: Response) {
    const userId = sessionUser(req).id;
    const prefs = await prisma.userPreference.findUnique({ where: { userId } });
    return AppResponse.ok(res, 'OK', { preferences: prefs || {} });
  }

  static async updatePreferences(req: Request, res: Response) {
    const userId = sessionUser(req).id;
    const body = preferencesSchema.parse(req.body);
    const prefs = await prisma.userPreference.upsert({
      where: { userId },
      create: { userId, ...body },
      update: body,
    });
    return AppResponse.ok(res, 'OK', { preferences: prefs });
  }

  static async listPlaybooks(req: Request, res: Response) {
    const ownerId = sessionUser(req).id;
    const playbooks = await prisma.savedPlaybook.findMany({ where: { ownerId } });
    return AppResponse.ok(res, 'OK', { playbooks });
  }

  static async createPlaybook(req: Request, res: Response) {
    const ownerId = sessionUser(req).id;
    const { name, steps } = playbookSchema.parse(req.body);
    const playbook = await prisma.savedPlaybook.create({
      data: { ownerId, name, steps: steps as Prisma.InputJsonArray },
    });
    return AppResponse.created(res, 'Created', { playbook });
  }
}
