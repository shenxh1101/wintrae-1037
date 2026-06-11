import { Request, Response, NextFunction } from 'express';
import { get, all, run } from '../database/connection';
import { success } from '../utils/response';
import { generateId, getCurrentTime } from '../utils/common';
import { AppError } from '../middlewares/errorHandler';
import { v4 as uuidv4 } from 'uuid';
import dayjs from 'dayjs';

function generateDrillCode(type: string, idx: number) {
  const prefix = type === 'river' ? 'DR' : type === 'reservoir' ? 'DS' : 'DP';
  return `${prefix}-${String(idx).padStart(3, '0')}`;
}

export function createDrillPoint(req: Request, res: Response, next: NextFunction) {
  try {
    const { name, code, type, location, warning_water_level, critical_water_level, warning_rainfall,
            district, responsibility_area, person_in_charge, contact_phone } = req.body;
    if (!name || !type) throw new AppError('站点名称和类型必填', 400);

    const id = uuidv4();
    const drillCode = code || generateDrillCode(type, Math.floor(Math.random() * 1000));
    const now = getCurrentTime();

    run(`
      INSERT INTO monitoring_points
        (id, name, code, type, category, location, warning_water_level, critical_water_level,
         normal_water_level, warning_rainfall, status, device_status, is_drill,
         district, responsibility_area, person_in_charge, contact_phone, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', 'offline', 1, ?, ?, ?, ?, ?, ?)
    `, [id, `[演练] ${name}`, drillCode, type, 'drill', location || '演练区域',
        warning_water_level || 3.5, critical_water_level || 4.2,
        (warning_water_level || 3.5) * 0.7, warning_rainfall || 30,
        district || '演练区', responsibility_area || '演练片区',
        person_in_charge || '演练员', contact_phone || '13800000000',
        now, now]);

    const point = get('SELECT * FROM monitoring_points WHERE id = ?', [id]);
    return success(res, point, '演练监测点创建成功');
  } catch (err) {
    next(err);
  }
}

export function batchGenerateDrillData(req: Request, res: Response, next: NextFunction) {
  try {
    const { point_count = 3, days = 1, alert_count = 3, start_time } = req.body;

    const types = ['river', 'reservoir', 'pumping_station'];
    const typeNames: Record<string, string> = {
      river: '演练河道',
      reservoir: '演练水库',
      pumping_station: '演练泵站'
    };
    const districts = ['演练东区', '演练西区', '演练南区'];
    const areas = ['演练片A', '演练片B', '演练片C'];
    const persons = ['演练员张三', '演练员李四', '演练员王五'];

    const now = dayjs(start_time || undefined);
    const pointIds: string[] = [];

    for (let i = 0; i < Number(point_count); i++) {
      const type = types[i % types.length];
      const id = uuidv4();
      const code = generateDrillCode(type, i + 1);
      const warning = type === 'reservoir' ? 28 : type === 'pumping_station' ? 5 : 3.5;
      const critical = type === 'reservoir' ? 30 : type === 'pumping_station' ? 6 : 4.2;

      run(`
        INSERT INTO monitoring_points
          (id, name, code, type, category, location, warning_water_level, critical_water_level,
           normal_water_level, warning_rainfall, status, device_status, is_drill,
           district, responsibility_area, person_in_charge, contact_phone,
           last_report_time, created_at, updated_at)
        VALUES (?, ?, ?, ?, 'drill', '演练区域', ?, ?, ?, 50, 'active', 'online', 1,
                ?, ?, ?, '13800000000', ?, ?, ?)
      `, [id, `[演练] ${typeNames[type]}${i + 1}号`, code, type, warning, critical, warning * 0.7,
          districts[i % 3], areas[i % 3], persons[i % 3],
          now.format('YYYY-MM-DD HH:mm:ss'),
          now.format('YYYY-MM-DD HH:mm:ss'), now.format('YYYY-MM-DD HH:mm:ss')]);

      pointIds.push(id);

      const daysNum = Number(days);
      for (let d = 0; d < daysNum; d++) {
        const reportCount = 8 + Math.floor(Math.random() * 8);
        for (let r = 0; r < reportCount; r++) {
          const reportTime = now.subtract(d, 'day').subtract(r * 3, 'hour').format('YYYY-MM-DD HH:mm:ss');
          const waterLevel = warning * (0.6 + Math.random() * 0.5);

          run(`INSERT INTO water_level_records (id, point_id, water_level, flow_rate, report_time)
               VALUES (?, ?, ?, ?, ?)`,
            [uuidv4(), id, Math.round(waterLevel * 100) / 100,
              Math.round(10 + Math.random() * 20), reportTime]);

          run(`INSERT INTO rainfall_records (id, point_id, rainfall, rainfall_1h, rainfall_24h, report_time)
               VALUES (?, ?, ?, ?, ?, ?)`,
            [uuidv4(), id, Math.round(Math.random() * 10),
              Math.round(Math.random() * 8),
              Math.round(20 + Math.random() * 40), reportTime]);
        }
      }
    }

    const alertTypes = ['water_level', 'rainfall', 'device_offline'];
    const alertLevels = ['critical', 'warning', 'info'];
    const alertTitles: Record<string, string[]> = {
      water_level: ['水位超警戒阈值告警', '水位超保证水位告警', '水位快速上涨告警'],
      rainfall: ['1小时降雨量超标告警', '24小时降雨量超标告警', '强降雨预警'],
      device_offline: ['设备离线告警', '设备长时间离线告警', '通讯中断告警']
    };

    const generatedAlerts: any[] = [];
    for (let i = 0; i < Number(alert_count); i++) {
      const pointId = pointIds[i % pointIds.length];
      const point = get<any>('SELECT * FROM monitoring_points WHERE id = ?', [pointId]);
      if (!point) continue;

      const typeIdx = i % 3;
      const alertType = alertTypes[typeIdx];
      const levelIdx = i < 2 ? 0 : (i < 5 ? 1 : 2);
      const alertLevel = alertLevels[levelIdx];
      const titleIdx = Math.floor(Math.random() * alertTitles[alertType].length);
      const title = alertTitles[alertType][titleIdx];

      const alertTime = now.subtract(Math.floor(Math.random() * 60 * 24 * Number(days)), 'minute')
        .format('YYYY-MM-DD HH:mm:ss');

      const value = alertType === 'water_level'
        ? Number((point.warning_water_level * (1.1 + Math.random() * 0.3)).toFixed(2))
        : alertType === 'rainfall'
        ? Math.round(40 + Math.random() * 60)
        : 30;
      const threshold = alertType === 'water_level'
        ? point.warning_water_level
        : alertType === 'rainfall'
        ? point.warning_rainfall
        : 30;

      const alertId = uuidv4();
      run(`
        INSERT INTO alerts (id, point_id, alert_type, alert_level, title, content,
                            value, threshold, status, report_time, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)
      `, [alertId, pointId, alertType, alertLevel, title,
          `${point.name} ${title}，当前值 ${value}，阈值 ${threshold}`,
          value, threshold, alertTime, alertTime]);

      run(`INSERT INTO alert_operations (id, alert_id, operation_type, operator, remark, created_at)
           VALUES (?, ?, 'create', 'system', '演练自动生成告警', ?)`,
        [uuidv4(), alertId, alertTime]);

      generatedAlerts.push({ id: alertId, point_name: point.name, title, alert_type: alertType, alert_level: alertLevel });
    }

    const drillPoints = all<any>('SELECT id, name, code, type, district, responsibility_area, person_in_charge FROM monitoring_points WHERE is_drill = 1 ORDER BY created_at DESC');
    const alertCount = get<any>('SELECT COUNT(*) as cnt FROM alerts a JOIN monitoring_points mp ON a.point_id = mp.id WHERE mp.is_drill = 1');
    const waterCount = get<any>('SELECT COUNT(*) as cnt FROM water_level_records w JOIN monitoring_points mp ON w.point_id = mp.id WHERE mp.is_drill = 1');
    const rainCount = get<any>('SELECT COUNT(*) as cnt FROM rainfall_records r JOIN monitoring_points mp ON r.point_id = mp.id WHERE mp.is_drill = 1');

    return success(res, {
      message: `成功生成 ${point_count} 个演练监测点、${alert_count} 条演练告警及历史上报数据`,
      drill_points_count: drillPoints.length,
      drill_alerts_count: alertCount?.cnt || 0,
      drill_water_records: waterCount?.cnt || 0,
      drill_rain_records: rainCount?.cnt || 0,
      points: drillPoints,
      alerts: generatedAlerts
    });
  } catch (err) {
    next(err);
  }
}

export function getDrillSummary(req: Request, res: Response, next: NextFunction) {
  try {
    const points = all<any>('SELECT id, name, code, type, district, responsibility_area, person_in_charge, device_status, last_report_time FROM monitoring_points WHERE is_drill = 1 ORDER BY created_at DESC');

    const pointIds = points.map(p => p.id);
    let alertCount = 0;
    let waterCount = 0;
    let rainCount = 0;
    let gateCount = 0;
    let workOrderCount = 0;
    let inspectionCount = 0;

    if (pointIds.length > 0) {
      const placeholders = pointIds.map(() => '?').join(',');
      alertCount = get<any>(`SELECT COUNT(*) as cnt FROM alerts WHERE point_id IN (${placeholders})`, pointIds)?.cnt || 0;
      waterCount = get<any>(`SELECT COUNT(*) as cnt FROM water_level_records WHERE point_id IN (${placeholders})`, pointIds)?.cnt || 0;
      rainCount = get<any>(`SELECT COUNT(*) as cnt FROM rainfall_records WHERE point_id IN (${placeholders})`, pointIds)?.cnt || 0;
      gateCount = get<any>(`SELECT COUNT(*) as cnt FROM gate_status_records WHERE point_id IN (${placeholders})`, pointIds)?.cnt || 0;
      workOrderCount = get<any>(`SELECT COUNT(*) as cnt FROM work_orders WHERE point_id IN (${placeholders})`, pointIds)?.cnt || 0;
      inspectionCount = get<any>(`SELECT COUNT(*) as cnt FROM inspection_records WHERE point_id IN (${placeholders})`, pointIds)?.cnt || 0;
    }

    return success(res, {
      drill_points_count: points.length,
      drill_alerts_count: alertCount,
      drill_water_records: waterCount,
      drill_rain_records: rainCount,
      drill_gate_records: gateCount,
      drill_work_orders: workOrderCount,
      drill_inspections: inspectionCount,
      points
    });
  } catch (err) {
    next(err);
  }
}

export function cleanupDrillData(req: Request, res: Response, next: NextFunction) {
  try {
    const { confirm } = req.body;
    if (confirm !== true && confirm !== 'true') {
      throw new AppError('请传入 confirm=true 确认清理演练数据', 400);
    }

    const drillPoints = all<any>('SELECT id FROM monitoring_points WHERE is_drill = 1');
    const pointIds = drillPoints.map((p: any) => p.id);

    let deleted = {
      points: 0,
      alerts: 0,
      alert_operations: 0,
      water_records: 0,
      rain_records: 0,
      gate_records: 0,
      work_orders: 0,
      work_order_operations: 0,
      inspections: 0,
      inspection_images: 0,
      scheduling_suggestions: 0
    };

    if (pointIds.length > 0) {
      const placeholders = pointIds.map(() => '?').join(',');

      const alertIds = all<any>(`SELECT id FROM alerts WHERE point_id IN (${placeholders})`, pointIds).map((a: any) => a.id);
      if (alertIds.length > 0) {
        const alertPH = alertIds.map(() => '?').join(',');
        run(`DELETE FROM alert_operations WHERE alert_id IN (${alertPH})`, alertIds);
        deleted.alert_operations = alertIds.length;
        run(`DELETE FROM alerts WHERE id IN (${alertPH})`, alertIds);
        deleted.alerts = alertIds.length;
      }

      const woIds = all<any>(`SELECT id FROM work_orders WHERE point_id IN (${placeholders})`, pointIds).map((w: any) => w.id);
      if (woIds.length > 0) {
        const woPH = woIds.map(() => '?').join(',');
        run(`DELETE FROM work_order_operations WHERE work_order_id IN (${woPH})`, woIds);
        deleted.work_order_operations = woIds.length;
        run(`DELETE FROM work_orders WHERE id IN (${woPH})`, woIds);
        deleted.work_orders = woIds.length;
      }

      const inspectionIds = all<any>(`SELECT id FROM inspection_records WHERE point_id IN (${placeholders})`, pointIds).map((i: any) => i.id);
      if (inspectionIds.length > 0) {
        const insPH = inspectionIds.map(() => '?').join(',');
        run(`DELETE FROM inspection_images WHERE inspection_id IN (${insPH})`, inspectionIds);
        deleted.inspection_images = inspectionIds.length;
        run(`DELETE FROM inspection_records WHERE id IN (${insPH})`, inspectionIds);
        deleted.inspections = inspectionIds.length;
      }

      run(`DELETE FROM water_level_records WHERE point_id IN (${placeholders})`, pointIds);
      deleted.water_records = get<any>(`SELECT changes() as c`)?.c || 0;

      run(`DELETE FROM rainfall_records WHERE point_id IN (${placeholders})`, pointIds);
      deleted.rain_records = get<any>(`SELECT changes() as c`)?.c || 0;

      run(`DELETE FROM gate_status_records WHERE point_id IN (${placeholders})`, pointIds);
      deleted.gate_records = get<any>(`SELECT changes() as c`)?.c || 0;

      run(`DELETE FROM scheduling_suggestions WHERE point_id IN (${placeholders})`, pointIds);
      deleted.scheduling_suggestions = get<any>(`SELECT changes() as c`)?.c || 0;

      run(`DELETE FROM monitoring_points WHERE id IN (${placeholders})`, pointIds);
      deleted.points = pointIds.length;
    }

    return success(res, {
      message: '演练数据清理完成',
      deleted
    });
  } catch (err) {
    next(err);
  }
}
