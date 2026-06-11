import { Router } from 'express';
import {
  getMonitoringPoints,
  getMonitoringPoint,
  createMonitoringPoint,
  updateMonitoringPoint,
  deleteMonitoringPoint,
  getDeviceStatus,
  getDeviceHealthStatus,
  getAllDeviceHealthStatus,
  getDeviceHealthTrendStatus,
  getAllDeviceHealthTrendStatus,
  getDeviceHealthPredictionStatus,
  getHighRiskDevicesList
} from '../controllers/monitoringPointController';

const router = Router();

router.get('/', getMonitoringPoints);
router.get('/device-status', getDeviceStatus);
router.get('/device-health', getAllDeviceHealthStatus);
router.get('/device-health-trend', getAllDeviceHealthTrendStatus);
router.get('/high-risk-devices', getHighRiskDevicesList);
router.get('/:id/device-health', getDeviceHealthStatus);
router.get('/:id/device-health-trend', getDeviceHealthTrendStatus);
router.get('/:id/health-prediction', getDeviceHealthPredictionStatus);
router.get('/:id', getMonitoringPoint);
router.post('/', createMonitoringPoint);
router.put('/:id', updateMonitoringPoint);
router.delete('/:id', deleteMonitoringPoint);

export default router;
