import { Router } from 'express';
import {
  reportRainfall,
  getLatestRainfall,
  getRainfallHistory,
  getRainfallCurve
} from '../controllers/rainfallController';

const router = Router();

router.post('/report', reportRainfall);
router.get('/latest/:point_id', getLatestRainfall);
router.get('/history/:point_id', getRainfallHistory);
router.get('/curve/:point_id', getRainfallCurve);

export default router;
