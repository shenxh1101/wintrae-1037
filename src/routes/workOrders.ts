import { Router } from 'express';
import {
  createWorkOrder,
  getWorkOrders,
  getWorkOrder,
  updateWorkOrder,
  assignWorkOrder,
  startWorkOrder,
  resolveWorkOrder,
  acceptWorkOrder,
  closeWorkOrder,
  getWorkOrderStatistics
} from '../controllers/workOrderController';

const router = Router();

router.post('/', createWorkOrder);
router.get('/', getWorkOrders);
router.get('/statistics', getWorkOrderStatistics);
router.get('/:id', getWorkOrder);
router.put('/:id', updateWorkOrder);
router.post('/:id/assign', assignWorkOrder);
router.post('/:id/start', startWorkOrder);
router.post('/:id/resolve', resolveWorkOrder);
router.post('/:id/accept', acceptWorkOrder);
router.post('/:id/close', closeWorkOrder);

export default router;
