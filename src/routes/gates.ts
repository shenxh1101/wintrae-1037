import { Router } from 'express';
import {
  syncGateStatus,
  batchSyncGateStatus,
  getLatestGateStatus,
  getGateHistory
} from '../controllers/gateController';

const router = Router();

router.post('/sync', syncGateStatus);
router.post('/batch-sync', batchSyncGateStatus);
router.get('/latest/:point_id', getLatestGateStatus);
router.get('/history/:point_id', getGateHistory);

export default router;
