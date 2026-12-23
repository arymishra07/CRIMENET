import { Router } from 'express';
import { getDashboardSummary } from '../dashboard/dashboard.controller.js';
import { requireAuth } from '../middleware/require-auth.middleware.js';
import { requirePermission } from '../auth/rbac.middleware.js';

const router = Router();

// Allow any authenticated user to view their own dashboard summary (scoping is internal)
router.get('/summary', requireAuth, getDashboardSummary);

export default router;
