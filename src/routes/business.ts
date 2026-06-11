import { Router } from 'express';
import {
  getDutyBoard,
  getRealtimeOverview,
  getSchedulingSuggestions,
  generateSchedulingSuggestion,
  generateSmsContent,
  generateGroupBriefing,
  getDailyReport,
  getMonthlyReport,
  getApiLogs
} from '../controllers/businessController';

const router = Router();

router.get('/duty-board', getDutyBoard);
router.get('/realtime-overview', getRealtimeOverview);

router.get('/scheduling-suggestions', getSchedulingSuggestions);
router.post('/scheduling-suggestions/generate', generateSchedulingSuggestion);

router.post('/sms/generate', generateSmsContent);
router.post('/sms/group-briefing', generateGroupBriefing);

router.get('/reports/daily', getDailyReport);
router.get('/reports/monthly', getMonthlyReport);

router.get('/api-logs', getApiLogs);

export default router;
