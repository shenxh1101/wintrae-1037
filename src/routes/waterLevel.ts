import { Router } from 'express';
import {
  reportWaterLevel,
  getLatestWaterLevel,
  getWaterLevelHistory,
  getWaterLevelCurve
} from '../controllers/waterLevelController';

const router = Router();

router.post('/report', reportWaterLevel);
router.get('/latest/:point_id', getLatestWaterLevel);
router.get('/history/:point_id', getWaterLevelHistory);
router.get('/curve/:point_id', getWaterLevelCurve);

export default router;
