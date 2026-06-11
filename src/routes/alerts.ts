import { Router } from 'express';
import {
  getAlerts,
  getAlert,
  confirmAlert,
  assignAlert,
  closeAlert,
  getAlertStatistics
} from '../controllers/alertController';

const router = Router();

router.get('/', getAlerts);
router.get('/statistics', getAlertStatistics);
router.get('/:id', getAlert);
router.put('/:id/confirm', confirmAlert);
router.put('/:id/assign', assignAlert);
router.put('/:id/close', closeAlert);

export default router;
