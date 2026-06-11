import { Router } from 'express';
import monitoringPointsRouter from './monitoringPoints';
import waterLevelRouter from './waterLevel';
import rainfallRouter from './rainfall';
import gatesRouter from './gates';
import alertsRouter from './alerts';
import inspectionsRouter from './inspections';
import businessRouter from './business';
import workOrdersRouter from './workOrders';

const router = Router();

router.use('/monitoring-points', monitoringPointsRouter);
router.use('/water-level', waterLevelRouter);
router.use('/rainfall', rainfallRouter);
router.use('/gates', gatesRouter);
router.use('/alerts', alertsRouter);
router.use('/inspections', inspectionsRouter);
router.use('/business', businessRouter);
router.use('/work-orders', workOrdersRouter);

export default router;
