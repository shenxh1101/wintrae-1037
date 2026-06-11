import { Router } from 'express';
import {
  getMonitoringPoints,
  getMonitoringPoint,
  createMonitoringPoint,
  updateMonitoringPoint,
  deleteMonitoringPoint,
  getDeviceStatus
} from '../controllers/monitoringPointController';

const router = Router();

router.get('/', getMonitoringPoints);
router.get('/device-status', getDeviceStatus);
router.get('/:id', getMonitoringPoint);
router.post('/', createMonitoringPoint);
router.put('/:id', updateMonitoringPoint);
router.delete('/:id', deleteMonitoringPoint);

export default router;
