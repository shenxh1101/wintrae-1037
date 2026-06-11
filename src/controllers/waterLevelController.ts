import { Request, Response, NextFunction } from 'express';
import { get, all, run } from '../database/connection';
import { success, paginate } from '../utils/response';
import { generateId, getCurrentTime } from '../utils/common';
import { AppError } from '../middlewares/errorHandler';
import { processWaterLevelAlert } from '../services/alertService';

export function reportWaterLevel(req: Request, res: Response, next: NextFunction) {
  try {
    const { point_id, water_level, flow_rate, report_time, device_code } = req.body;

    if (!point_id || water_level === undefined) {
      throw new AppError('监测点ID和水位不能为空', 400);
    }

    const point = get<any>('SELECT id, name, device_status FROM monitoring_points WHERE id = ?', [point_id]);
    if (!point) {
      throw new AppError('监测点不存在', 404, 404);
    }

    const id = generateId();
    const reportTime = report_time || getCurrentTime();

    run(`
      INSERT INTO water_level_records 
        (id, point_id, water_level, flow_rate, report_time, device_code)
      VALUES (?, ?, ?, ?, ?, ?)
    `, [id, point_id, water_level, flow_rate || null, reportTime, device_code || null]);

    run(`
      UPDATE monitoring_points 
      SET device_status = 'online', last_report_time = ?
      WHERE id = ?
    `, [reportTime, point_id]);

    processWaterLevelAlert(point_id, water_level);

    const record = get('SELECT * FROM water_level_records WHERE id = ?', [id]);
    return success(res, record, '上报成功');
  } catch (err) {
    next(err);
  }
}

export function getLatestWaterLevel(req: Request, res: Response, next: NextFunction) {
  try {
    const { point_id } = req.params;
    
    const record = get<any>(`
      SELECT wlr.*, mp.name as point_name, mp.code as point_code
      FROM water_level_records wlr
      JOIN monitoring_points mp ON wlr.point_id = mp.id
      WHERE wlr.point_id = ?
      ORDER BY wlr.report_time DESC
      LIMIT 1
    `, [point_id]);

    if (!record) {
      throw new AppError('暂无水位数据', 404, 404);
    }

    return success(res, record);
  } catch (err) {
    next(err);
  }
}

export function getWaterLevelHistory(req: Request, res: Response, next: NextFunction) {
  try {
    const { point_id } = req.params;
    const { start_time, end_time, page = 1, pageSize = 100 } = req.query;

    let sql = `
      SELECT wlr.*, mp.name as point_name, mp.code as point_code
      FROM water_level_records wlr
      JOIN monitoring_points mp ON wlr.point_id = mp.id
      WHERE wlr.point_id = ?
    `;
    const params: any[] = [point_id];

    if (start_time) {
      sql += ' AND wlr.report_time >= ?';
      params.push(start_time);
    }
    if (end_time) {
      sql += ' AND wlr.report_time <= ?';
      params.push(end_time);
    }

    const countSql = sql.replace('wlr.*, mp.name as point_name, mp.code as point_code', 'COUNT(*) as total');
    const totalResult = get<any>(countSql, params);
    const total = totalResult?.total || 0;

    const offset = (Number(page) - 1) * Number(pageSize);
    sql += ' ORDER BY wlr.report_time DESC LIMIT ? OFFSET ?';
    params.push(Number(pageSize), offset);

    const list = all(sql, params);
    
    return paginate(res, list, total);
  } catch (err) {
    next(err);
  }
}

export function getWaterLevelCurve(req: Request, res: Response, next: NextFunction) {
  try {
    const { point_id } = req.params;
    const { start_time, end_time, interval = 'hour' } = req.query;

    let groupBy = "strftime('%Y-%m-%d %H:00:00', report_time)";
    if (interval === 'day') {
      groupBy = "strftime('%Y-%m-%d', report_time)";
    } else if (interval === 'hour') {
      groupBy = "strftime('%Y-%m-%d %H:00:00', report_time)";
    }

    let sql = `
      SELECT 
        ${groupBy} as time_point,
        AVG(water_level) as avg_water_level,
        MAX(water_level) as max_water_level,
        MIN(water_level) as min_water_level,
        AVG(flow_rate) as avg_flow_rate
      FROM water_level_records
      WHERE point_id = ?
    `;
    const params: any[] = [point_id];

    if (start_time) {
      sql += ' AND report_time >= ?';
      params.push(start_time);
    }
    if (end_time) {
      sql += ' AND report_time <= ?';
      params.push(end_time);
    }

    sql += ' GROUP BY time_point ORDER BY time_point ASC';

    const data = all(sql, params);
    return success(res, data);
  } catch (err) {
    next(err);
  }
}
