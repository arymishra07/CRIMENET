import { Router } from 'express';
import { asyncHandler } from '../utils/async-handler.js';
import { requireAuth } from '../middleware/require-auth.middleware.js';
import { PreferencesController } from '../controllers/preferences.controller.js';

export const preferencesRouter = Router();

preferencesRouter.use(requireAuth);

preferencesRouter.get('/me/preferences', asyncHandler(PreferencesController.getPreferences));
preferencesRouter.put('/me/preferences', asyncHandler(PreferencesController.updatePreferences));

preferencesRouter.get('/playbooks', asyncHandler(PreferencesController.listPlaybooks));
preferencesRouter.post('/playbooks', asyncHandler(PreferencesController.createPlaybook));
