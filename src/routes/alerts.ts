import { Router } from 'express';
import {
  getAlerts,
  getAlert,
  confirmAlert,
  assignAlert,
  closeAlert,
  getAlertStatistics,
  addProgress,
  getAlertOperations
} from '../controllers/alertController';

const router = Router();

router.get('/', getAlerts);
router.get('/statistics', getAlertStatistics);
router.get('/:id', getAlert);
router.get('/:id/operations', getAlertOperations);
router.put('/:id/confirm', confirmAlert);
router.put('/:id/assign', assignAlert);
router.put('/:id/close', closeAlert);
router.post('/:id/progress', addProgress);

export default router;
