import { Request, Response, NextFunction } from 'express';
import { get, all, run } from '../database/connection';
import { success, paginate } from '../utils/response';
import { v4 as uuidv4 } from 'uuid';
import dayjs from 'dayjs';
import { AppError } from '../middlewares/errorHandler';

export function getDutyBoard(req: Request, res: Response, next: NextFunction) {
  try {
    const { date } = req.query;
    const targetDate = date ? dayjs(date as string).format('YYYY-MM-DD') : dayjs().format('YYYY-MM-DD');

    const dutyList = all(`
      SELECT * FROM duty_schedule 
      WHERE duty_date = ?
      ORDER BY 
        CASE shift 
          WHEN 'morning' THEN 1 
          WHEN 'afternoon' THEN 2 
          WHEN 'night' THEN 3 
        END
    `, [targetDate]);

    const pointStats = get<any>(`
      SELECT 
        COUNT(*) as total_points,
        SUM(CASE WHEN device_status = 'online' THEN 1 ELSE 0 END) as online_points,
        SUM(CASE WHEN device_status = 'offline' THEN 1 ELSE 0 END) as offline_points,
        SUM(CASE WHEN type = 'river' THEN 1 ELSE 0 END) as river_points,
        SUM(CASE WHEN type = 'reservoir' THEN 1 ELSE 0 END) as reservoir_points,
        SUM(CASE WHEN type = 'pumping_station' THEN 1 ELSE 0 END) as pumping_points
      FROM monitoring_points
      WHERE status = 'active'
    `) || {};

    const alertStats = get<any>(`
      SELECT 
        COUNT(*) as total_alerts,
        SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) as pending_alerts,
        SUM(CASE WHEN alert_level = 'critical' AND status != 'closed' THEN 1 ELSE 0 END) as critical_alerts,
        SUM(CASE WHEN alert_level = 'warning' AND status != 'closed' THEN 1 ELSE 0 END) as warning_alerts
      FROM alerts
      WHERE DATE(report_time) = ?
    `, [targetDate]) || {};

    const todayAlerts = all<any>(`
      SELECT a.*, mp.name as point_name, mp.code as point_code
      FROM alerts a
      JOIN monitoring_points mp ON a.point_id = mp.id
      WHERE DATE(a.report_time) = ?
      ORDER BY 
        CASE a.alert_level 
          WHEN 'critical' THEN 1 
          WHEN 'warning' THEN 2 
          ELSE 3 
        END,
        a.report_time DESC
      LIMIT 10
    `, [targetDate]);

    const overWarningPoints = all<any>(`
      SELECT mp.id, mp.name, mp.code, mp.type, mp.warning_water_level, 
             mp.critical_water_level, wlr.water_level, wlr.report_time
      FROM monitoring_points mp
      JOIN (
        SELECT point_id, water_level, report_time,
               ROW_NUMBER() OVER (PARTITION BY point_id ORDER BY report_time DESC) as rn
        FROM water_level_records
      ) wlr ON mp.id = wlr.point_id AND wlr.rn = 1
      WHERE mp.status = 'active' AND wlr.water_level >= mp.warning_water_level
      ORDER BY wlr.water_level DESC
    `);

    return success(res, {
      date: targetDate,
      duty_list: dutyList,
      point_stats: pointStats,
      alert_stats: alertStats,
      recent_alerts: todayAlerts,
      over_warning_points: overWarningPoints
    });
  } catch (err) {
    next(err);
  }
}

export function getRealtimeOverview(req: Request, res: Response, next: NextFunction) {
  try {
    const points = all(`
      SELECT id, name, code, type, device_status, warning_water_level, critical_water_level
      FROM monitoring_points
      WHERE status = 'active'
      ORDER BY type, name
    `);

    const result: any[] = [];
    for (const point of points as any[]) {
      const latestWater = get<any>(`
        SELECT water_level, flow_rate, report_time
        FROM water_level_records
        WHERE point_id = ?
        ORDER BY report_time DESC
        LIMIT 1
      `, [point.id]);

      const latestRainfall = get<any>(`
        SELECT rainfall, rainfall_1h, rainfall_24h, report_time
        FROM rainfall_records
        WHERE point_id = ?
        ORDER BY report_time DESC
        LIMIT 1
      `, [point.id]);

      const latestGates = all<any>(`
        SELECT gate_no, opening, status
        FROM gate_status_records
        WHERE point_id = ?
        ORDER BY report_time DESC
      `, [point.id]);

      const gateMap = new Map<string, any>();
      for (const gate of latestGates) {
        if (!gateMap.has(gate.gate_no)) {
          gateMap.set(gate.gate_no, gate);
        }
      }

      result.push({
        ...point,
        latest_water_level: latestWater || null,
        latest_rainfall: latestRainfall || null,
        gates: Array.from(gateMap.values())
      });
    }

    return success(res, result);
  } catch (err) {
    next(err);
  }
}

export function getSchedulingSuggestions(req: Request, res: Response, next: NextFunction) {
  try {
    const { status, priority, page = 1, pageSize = 20 } = req.query;

    let sql = 'SELECT * FROM scheduling_suggestions WHERE 1=1';
    const params: any[] = [];

    if (status) {
      sql += ' AND status = ?';
      params.push(status);
    }
    if (priority) {
      sql += ' AND priority = ?';
      params.push(priority);
    }

    const countSql = sql.replace('*', 'COUNT(*) as total');
    const totalResult = get<any>(countSql, params);
    const total = totalResult?.total || 0;

    const offset = (Number(page) - 1) * Number(pageSize);
    sql += ' ORDER BY generated_at DESC LIMIT ? OFFSET ?';
    params.push(Number(pageSize), offset);

    const list = all(sql, params);

    return paginate(res, list, total);
  } catch (err) {
    next(err);
  }
}

export function generateSchedulingSuggestion(_req: Request, res: Response, next: NextFunction) {
  try {
    const suggestions: any[] = [];

    const highWaterPoints = all<any>(`
      SELECT mp.id, mp.name, mp.type, wlr.water_level, mp.critical_water_level, mp.warning_water_level
      FROM monitoring_points mp
      JOIN (
        SELECT point_id, water_level, report_time,
               ROW_NUMBER() OVER (PARTITION BY point_id ORDER BY report_time DESC) as rn
        FROM water_level_records
      ) wlr ON mp.id = wlr.point_id AND wlr.rn = 1
      WHERE mp.status = 'active' AND wlr.water_level >= mp.warning_water_level
    `);

    for (const point of highWaterPoints) {
      const id = uuidv4();
      const level = point.water_level >= point.critical_water_level ? 'high' : 'medium';
      const typeText = point.type === 'reservoir' ? '水库' : point.type === 'river' ? '河道' : '泵站';
      
      let content = '';
      if (point.type === 'reservoir') {
        content = `${point.name}当前水位${point.water_level}米，已超过警戒水位。建议开闸泄洪，控制下泄流量，确保水库安全。`;
      } else if (point.type === 'river') {
        content = `${point.name}当前水位${point.water_level}米，已超过警戒水位。建议加固堤防，加强巡查，做好转移准备。`;
      } else {
        content = `${point.name}当前水位${point.water_level}米，水位偏高。建议启动备用机组，加大排水能力。`;
      }

      run(`
        INSERT INTO scheduling_suggestions 
          (id, point_id, suggestion_type, title, content, priority, generated_at)
        VALUES (?, ?, ?, ?, ?, ?, datetime('now', 'localtime'))
      `, [id, point.id, point.type, `${typeText}调度建议`, content, level]);

      suggestions.push({ id, title: content, priority: level, point_id: point.id });
    }

    const heavyRainPoints = all<any>(`
      SELECT mp.id, mp.name, mp.type, rr.rainfall_24h
      FROM monitoring_points mp
      JOIN (
        SELECT point_id, rainfall_24h, report_time,
               ROW_NUMBER() OVER (PARTITION BY point_id ORDER BY report_time DESC) as rn
        FROM rainfall_records
      ) rr ON mp.id = rr.point_id AND rr.rn = 1
      WHERE mp.status = 'active' AND rr.rainfall_24h >= mp.warning_rainfall
    `);

    for (const point of heavyRainPoints) {
      const id = uuidv4();
      const content = `${point.name}24小时累计降雨${point.rainfall_24h}毫米，降雨量大。建议警惕山洪、滑坡等次生灾害，加强巡查预警。`;

      run(`
        INSERT INTO scheduling_suggestions 
          (id, point_id, suggestion_type, title, content, priority, generated_at)
        VALUES (?, ?, 'rainfall', ?, ?, 'high', datetime('now', 'localtime'))
      `, [id, point.id, '降雨预警建议', content]);

      suggestions.push({ id, title: content, priority: 'high', point_id: point.id });
    }

    const offlinePoints = all<any>(`
      SELECT id, name, type, last_report_time
      FROM monitoring_points
      WHERE status = 'active' AND device_status = 'offline'
    `);

    for (const point of offlinePoints) {
      const id = uuidv4();
      const content = `${point.name}监测设备离线，最后上报时间：${point.last_report_time}。建议尽快安排人员检查设备，确保监测数据正常。`;

      run(`
        INSERT INTO scheduling_suggestions 
          (id, point_id, suggestion_type, title, content, priority, generated_at)
        VALUES (?, ?, 'device', ?, ?, 'medium', datetime('now', 'localtime'))
      `, [id, point.id, '设备维护建议', content]);

      suggestions.push({ id, title: content, priority: 'medium', point_id: point.id });
    }

    return success(res, {
      generated: suggestions.length,
      suggestions
    }, `已生成${suggestions.length}条调度建议`);
  } catch (err) {
    next(err);
  }
}

export function generateSmsContent(req: Request, res: Response, next: NextFunction) {
  try {
    const { alert_id, template_type = 'alert' } = req.body;

    if (!alert_id) {
      const alerts = all<any>(`
        SELECT a.*, mp.name as point_name
        FROM alerts a
        JOIN monitoring_points mp ON a.point_id = mp.id
        WHERE a.status = 'pending'
        ORDER BY a.created_at DESC
        LIMIT 5
      `);

      const smsList: any[] = [];
      for (const alert of alerts) {
        smsList.push({
          alert_id: alert.id,
          sms_content: `【水利预警】${alert.title}。${alert.content}请及时处理。`,
          phone_numbers: []
        });
      }
      return success(res, smsList);
    }

    const alert = get<any>(`
      SELECT a.*, mp.name as point_name, mp.code as point_code
      FROM alerts a
      JOIN monitoring_points mp ON a.point_id = mp.id
      WHERE a.id = ?
    `, [alert_id]);

    if (!alert) {
      throw new AppError('告警不存在', 404, 404);
    }

    let smsContent = '';
    if (template_type === 'alert') {
      smsContent = `【水利预警】${alert.title}。${alert.content}请及时处理。`;
    } else if (template_type === 'duty') {
      smsContent = `【防汛值班】提醒：今日值班人员请注意，${alert.point_name}发生${alert.title}，请关注。`;
    } else if (template_type === 'summary') {
      smsContent = `【水情简报】${alert.point_name}${alert.alert_type === 'water_level' ? '水位' : '雨量'}异常，当前值${alert.value}，请关注。`;
    }

    return success(res, {
      alert_id,
      template_type,
      sms_content: smsContent,
      suggestion: '建议发送给值班领导、现场负责人及相关运维人员'
    });
  } catch (err) {
    next(err);
  }
}

export function getDailyReport(req: Request, res: Response, next: NextFunction) {
  try {
    const { date } = req.query;
    const targetDate = date ? dayjs(date as string).format('YYYY-MM-DD') : dayjs().format('YYYY-MM-DD');
    const startOfDay = `${targetDate} 00:00:00`;
    const endOfDay = `${targetDate} 23:59:59`;

    const points = all('SELECT * FROM monitoring_points WHERE status = ?', ['active']);

    const pointReports: any[] = [];
    for (const point of points as any[]) {
      const waterStats = get<any>(`
        SELECT 
          AVG(water_level) as avg_level,
          MAX(water_level) as max_level,
          MIN(water_level) as min_level,
          COUNT(*) as record_count
        FROM water_level_records
        WHERE point_id = ? AND report_time BETWEEN ? AND ?
      `, [point.id, startOfDay, endOfDay]) || {};

      const rainStats = get<any>(`
        SELECT 
          SUM(rainfall) as total_rainfall,
          MAX(rainfall_1h) as max_1h_rainfall,
          COUNT(*) as record_count
        FROM rainfall_records
        WHERE point_id = ? AND report_time BETWEEN ? AND ?
      `, [point.id, startOfDay, endOfDay]) || {};

      pointReports.push({
        point_id: point.id,
        point_name: point.name,
        point_code: point.code,
        type: point.type,
        water_level: waterStats,
        rainfall: rainStats
      });
    }

    const alertStats = get<any>(`
      SELECT 
        COUNT(*) as total,
        SUM(CASE WHEN alert_level = 'critical' THEN 1 ELSE 0 END) as critical_count,
        SUM(CASE WHEN alert_level = 'warning' THEN 1 ELSE 0 END) as warning_count,
        SUM(CASE WHEN alert_type = 'water_level' THEN 1 ELSE 0 END) as water_level_alerts,
        SUM(CASE WHEN alert_type = 'rainfall' THEN 1 ELSE 0 END) as rainfall_alerts,
        SUM(CASE WHEN alert_type = 'device_offline' THEN 1 ELSE 0 END) as device_alerts
      FROM alerts
      WHERE report_time BETWEEN ? AND ?
    `, [startOfDay, endOfDay]) || {};

    const inspectionCount = get<any>(`
      SELECT COUNT(*) as cnt FROM inspection_records
      WHERE inspection_time BETWEEN ? AND ?
    `, [startOfDay, endOfDay]) || {};

    return success(res, {
      date: targetDate,
      point_reports: pointReports,
      alert_statistics: alertStats,
      inspection_count: inspectionCount.cnt || 0
    });
  } catch (err) {
    next(err);
  }
}

export function getMonthlyReport(req: Request, res: Response, next: NextFunction) {
  try {
    const { year, month } = req.query;
    
    const now = dayjs();
    const targetYear = year ? Number(year) : now.year();
    const targetMonth = month ? Number(month) : now.month() + 1;
    
    const startDate = dayjs(`${targetYear}-${String(targetMonth).padStart(2, '0')}-01`).format('YYYY-MM-DD HH:mm:ss');
    const endDate = dayjs(startDate).endOf('month').format('YYYY-MM-DD HH:mm:ss');

    const dailyWaterStats = all(`
      SELECT 
        DATE(report_time) as date,
        point_id,
        AVG(water_level) as avg_level,
        MAX(water_level) as max_level,
        MIN(water_level) as min_level
      FROM water_level_records
      WHERE report_time BETWEEN ? AND ?
      GROUP BY DATE(report_time), point_id
      ORDER BY date
    `, [startDate, endDate]);

    const alertStats = all(`
      SELECT 
        DATE(report_time) as date,
        COUNT(*) as total,
        SUM(CASE WHEN alert_level = 'critical' THEN 1 ELSE 0 END) as critical_count,
        SUM(CASE WHEN alert_level = 'warning' THEN 1 ELSE 0 END) as warning_count
      FROM alerts
      WHERE report_time BETWEEN ? AND ?
      GROUP BY DATE(report_time)
      ORDER BY date
    `, [startDate, endDate]);

    const points = all('SELECT id, name, code, type FROM monitoring_points WHERE status = ?', ['active']);

    const monthSummary = get<any>(`
      SELECT 
        COUNT(*) as total_alerts,
        SUM(CASE WHEN alert_level = 'critical' THEN 1 ELSE 0 END) as critical_alerts,
        SUM(CASE WHEN alert_level = 'warning' THEN 1 ELSE 0 END) as warning_alerts,
        SUM(CASE WHEN status = 'closed' THEN 1 ELSE 0 END) as closed_alerts
      FROM alerts
      WHERE report_time BETWEEN ? AND ?
    `, [startDate, endDate]) || {};

    const inspectionSummary = get<any>(`
      SELECT COUNT(*) as total_inspections, 
             COUNT(DISTINCT point_id) as inspected_points
      FROM inspection_records
      WHERE inspection_time BETWEEN ? AND ?
    `, [startDate, endDate]) || {};

    return success(res, {
      year: targetYear,
      month: targetMonth,
      start_date: startDate,
      end_date: endDate,
      points,
      daily_water_stats: dailyWaterStats,
      daily_alert_stats: alertStats,
      month_summary: monthSummary,
      inspection_summary: inspectionSummary
    });
  } catch (err) {
    next(err);
  }
}

export function getApiLogs(req: Request, res: Response, next: NextFunction) {
  try {
    const { 
      method, path, status, start_time, end_time,
      page = 1, pageSize = 50 
    } = req.query;

    let sql = 'SELECT * FROM api_logs WHERE 1=1';
    const params: any[] = [];

    if (method) {
      sql += ' AND method = ?';
      params.push(method);
    }
    if (path) {
      sql += ' AND path LIKE ?';
      params.push(`%${path}%`);
    }
    if (status) {
      if (status === 'success') {
        sql += ' AND response_status < 400';
      } else if (status === 'error') {
        sql += ' AND response_status >= 400';
      }
    }
    if (start_time) {
      sql += ' AND created_at >= ?';
      params.push(start_time);
    }
    if (end_time) {
      sql += ' AND created_at <= ?';
      params.push(end_time);
    }

    const countSql = sql.replace('*', 'COUNT(*) as total');
    const totalResult = get<any>(countSql, params);
    const total = totalResult?.total || 0;

    const offset = (Number(page) - 1) * Number(pageSize);
    sql += ' ORDER BY created_at DESC LIMIT ? OFFSET ?';
    params.push(Number(pageSize), offset);

    const list = all(sql, params);
    
    return paginate(res, list, total);
  } catch (err) {
    next(err);
  }
}
