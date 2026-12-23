import { Router } from 'express';
import { asyncHandler } from '../utils/async-handler.js';
import { requireAuth } from '../middleware/require-auth.middleware.js';
import { requirePermission, requireWarrant } from '../auth/rbac.middleware.js';
import * as cdrController from '../controllers/cdr.controller.js';
import { hideNames } from '../sensitive/shown-names.js';
import * as callList from '../controllers/call-list.controller.js';

export const cdrRouter = Router({ mergeParams: true });

// All routes require auth
cdrRouter.use(requireAuth);

// Helper for requirePermission: caseId is from req.params
const caseResolver = async (req: any) => req.params.caseId;

// All endpoints require 'read' access to 'cdr' for the specific case
cdrRouter.use(requirePermission('cdr', 'read', { caseResolver }));
// The number of a protected person points to them as surely as the name.
cdrRouter.use(hideNames(caseResolver, 'NUMBERS'));

cdrRouter.get('/numbers', asyncHandler(cdrController.getNumbers));
cdrRouter.get('/calls', asyncHandler(callList.getCalls));
cdrRouter.get('/calls/download', asyncHandler(callList.downloadCalls));
cdrRouter.get('/cells', asyncHandler(callList.getCells));
cdrRouter.post('/daily-calls', asyncHandler(callList.getDailyCalls));
cdrRouter.post('/common-numbers', asyncHandler(cdrController.getCommonNumbers));
cdrRouter.post('/top-contacts', asyncHandler(cdrController.getTopContacts));
cdrRouter.post('/first-last', asyncHandler(cdrController.getFirstLast));
cdrRouter.post('/imei-imsi', asyncHandler(cdrController.getImeiImsiMap));

// TOWER_DUMP warrant required
cdrRouter.post('/tower-dump', requireWarrant('TOWER_DUMP'), asyncHandler(cdrController.getTowerDump));

cdrRouter.post('/location-trail', asyncHandler(cdrController.getLocationTrail));
cdrRouter.post('/conference-calls', asyncHandler(cdrController.getConferenceCalls));
cdrRouter.post('/follow-up-calls', asyncHandler(cdrController.getFollowUpCalls));
cdrRouter.post('/activity-heatmap', asyncHandler(cdrController.getActivityHeatmap));
cdrRouter.post('/burst-detection', asyncHandler(cdrController.getBurstDetection));
cdrRouter.post('/roaming-periods', asyncHandler(cdrController.getRoamingPeriods));

// Tower import endpoint requires 'write' access
cdrRouter.post('/towers/import', requirePermission('cdr', 'write', { caseResolver }), asyncHandler(cdrController.importTowerMaster));
