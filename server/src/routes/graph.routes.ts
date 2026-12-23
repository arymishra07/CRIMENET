import { withAudit } from '../middleware/audit.middleware.js';
import { Router } from 'express';
import { asyncHandler } from '../utils/async-handler.js';
import { requireAuth } from '../middleware/require-auth.middleware.js';
import { requirePermission } from '../auth/rbac.middleware.js';
import {
  getCentrality,
  getCommunities,
  getLinkPredictions,
  getAnomalies,
  getEdges,
  getChart,
} from '../controllers/graph.controller.js';

export const graphRouter = Router();

graphRouter.use(requireAuth);

const graphReadResolver = { caseResolver: (req: any) => Promise.resolve(req.params.caseId as string) };

graphRouter.get('/:caseId/chart',
  withAudit('GRAPH_QUERY', 'graph'),requirePermission('graph', 'read', graphReadResolver), asyncHandler(getChart));
graphRouter.get('/:caseId/centrality',
  withAudit('GRAPH_QUERY', 'graph'),requirePermission('graph', 'read', graphReadResolver), asyncHandler(getCentrality));
graphRouter.get('/:caseId/communities',
  withAudit('GRAPH_QUERY', 'graph'),requirePermission('graph', 'read', graphReadResolver), asyncHandler(getCommunities));
graphRouter.get('/:caseId/link-predictions',
  withAudit('GRAPH_QUERY', 'graph'),requirePermission('graph', 'read', graphReadResolver), asyncHandler(getLinkPredictions));
graphRouter.get('/:caseId/anomalies',
  withAudit('GRAPH_QUERY', 'graph'),requirePermission('graph', 'read', graphReadResolver), asyncHandler(getAnomalies));
graphRouter.get('/:caseId/edges',
  withAudit('GRAPH_QUERY', 'graph'),requirePermission('graph', 'read', graphReadResolver), asyncHandler(getEdges));
