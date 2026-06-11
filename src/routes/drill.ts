import { Router } from 'express';
import {
  createDrillPoint,
  batchGenerateDrillData,
  getDrillSummary,
  cleanupDrillData
} from '../controllers/drillController';

const router = Router();

router.post('/points', createDrillPoint);
router.post('/generate', batchGenerateDrillData);
router.get('/summary', getDrillSummary);
router.post('/cleanup', cleanupDrillData);

export default router;
