import express from 'express';
import cors from 'cors';
import path from 'path';
import fs from 'fs';
import { initDatabase } from './database/schema';
import apiLogger from './middlewares/apiLogger';
import errorHandler, { notFoundHandler } from './middlewares/errorHandler';
import routes from './routes';
import { success } from './utils/response';
import { startDeviceMonitor, stopDeviceMonitor } from './services/deviceMonitor';

const app = express();
const PORT = process.env.PORT || 3000;

async function startServer() {
  await initDatabase();

  const uploadDir = path.resolve(__dirname, '../uploads/inspections');
  if (!fs.existsSync(uploadDir)) {
    fs.mkdirSync(uploadDir, { recursive: true });
  }

  app.use(cors());
  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: true }));

  app.use(apiLogger);

  app.use('/uploads', express.static(path.resolve(__dirname, '../uploads')));

  app.get('/', (_req, res) => {
    return success(res, {
      name: '智慧水利后端服务',
      version: '1.1.0',
      description: '河道、水库、泵站业务系统统一接入水情与预警能力平台',
      features: ['设备离线自动告警', '告警处理时间线', '分组值班看板', '智能报告摘要'],
      apis: {
        '监测点管理': '/api/monitoring-points',
        '水位上报': '/api/water-level/report',
        '雨量接收': '/api/rainfall/report',
        '闸门状态同步': '/api/gates/sync',
        '告警管理': '/api/alerts',
        '告警进展反馈': '/api/alerts/:id/progress',
        '巡查记录': '/api/inspections',
        '业务看板': '/api/business/duty-board',
        '实时概览': '/api/business/realtime-overview',
        '调度建议': '/api/business/scheduling-suggestions',
        '短信生成': '/api/business/sms/generate',
        '日报(含摘要)': '/api/business/reports/daily',
        '月报(含摘要)': '/api/business/reports/monthly',
        '接口日志': '/api/business/api-logs'
      }
    }, '智慧水利后端服务运行中');
  });

  app.get('/health', (_req, res) => {
    return success(res, { status: 'ok', timestamp: new Date().toISOString() });
  });

  app.use('/api', routes);

  app.use(notFoundHandler);
  app.use(errorHandler);

  startDeviceMonitor();

  process.on('SIGINT', () => {
    stopDeviceMonitor();
    process.exit(0);
  });

  process.on('SIGTERM', () => {
    stopDeviceMonitor();
    process.exit(0);
  });

  app.listen(PORT, () => {
    console.log(`\n========================================`);
    console.log(`  智慧水利后端服务启动成功!`);
    console.log(`  服务地址: http://localhost:${PORT}`);
    console.log(`  API文档:  http://localhost:${PORT}/`);
    console.log(`  健康检查: http://localhost:${PORT}/health`);
    console.log(`========================================\n`);
  });
}

startServer().catch(err => {
  console.error('服务启动失败:', err);
  process.exit(1);
});

export default app;
