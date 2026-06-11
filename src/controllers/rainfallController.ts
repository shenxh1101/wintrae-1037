import { Request, Response, NextFunction } from 'express';
import { get, all, run } from '../database/connection';
import { success, paginate } from '../utils/response';
import { generateId, getCurrentTime } from '../utils/common';
import { AppError } from '../middlewares/errorHandler';
import { processRainfallAlert } from '../services/alertService';

export function reportRainfall(req: Request, res: Response, next: NextFunction) {
  try {
    const { 
      point_id, rainfall, rainfall_1h, rainfall_3h, 
      rainfall_6h, rainfall_24h, report_time, device_code 
    } = req.body;

    if (!point_id || rainfall === undefined) {
      throw new AppError('监测点ID和降雨量不能为空', 400);
    }

    const point = get<any>('SELECT id, name FROM monitoring_points WHERE id = ?', [point_id]);
    if (!point) {
      throw new AppError('监测点不存在', 404, 404);
    }

    const id = generateId();
    const reportTime = report_time || getCurrentTime();

    run(`
      INSERT INTO rainfall_records 
        (id, point_id, rainfall, rainfall_1h, rainfall_3h, 
         rainfall_6h, rainfall_24h, report_time, device_code)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, [
      id, point_id, rainfall, 
      rainfall_1h || null, rainfall_3h || null,
      rainfall_6h || null, rainfall_24h || null,
      reportTime, device_code || null
    ]);

    run(`
      UPDATE monitoring_points 
      SET device_status = 'online', last_report_time = ?
      WHERE id = ?
    `, [reportTime, point_id]);

    if (rainfall_1h !== undefined && rainfall_1h !== null) {
      processRainfallAlert(point_id, rainfall_1h);
    }

    const record = get('SELECT * FROM rainfall_records WHERE id = ?', [id]);
    return success(res, record, '上报成功');
  } catch (err) {
    next(err);
  }
}

export function getLatestRainfall(req: Request, res: Response, next: NextFunction) {
  try {
    const { point_id } = req.params;
    
    const record = get<any>(`
      SELECT rr.*, mp.name as point_name, mp.code as point_code
      FROM rainfall_records rr
      JOIN monitoring_points mp ON rr.point_id = mp.id
      WHERE rr.point_id = ?
      ORDER BY rr.report_time DESC
      LIMIT 1
    `, [point_id]);

    if (!record) {
      throw new AppError('暂无雨量数据', 404, 404);
    }

    return success(res, record);
  } catch (err) {
    next(err);
  }
}

export function getRainfallHistory(req: Request, res: Response, next: NextFunction) {
  try {
    const { point_id } = req.params;
    const { start_time, end_time, page = 1, pageSize = 100 } = req.query;

    let sql = `
      SELECT rr.*, mp.name as point_name, mp.code as point_code
      FROM rainfall_records rr
      JOIN monitoring_points mp ON rr.point_id = mp.id
      WHERE rr.point_id = ?
    `;
    const params: any[] = [point_id];

    if (start_time) {
      sql += ' AND rr.report_time >= ?';
      params.push(start_time);
    }
    if (end_time) {
      sql += ' AND rr.report_time <= ?';
      params.push(end_time);
    }

    const countSql = sql.replace('rr.*, mp.name as point_name, mp.code as point_code', 'COUNT(*) as total');
    const totalResult = get<any>(countSql, params);
    const total = totalResult?.total || 0;

    const offset = (Number(page) - 1) * Number(pageSize);
    sql += ' ORDER BY rr.report_time DESC LIMIT ? OFFSET ?';
    params.push(Number(pageSize), offset);

    const list = all(sql, params);
    
    return paginate(res, list, total);
  } catch (err) {
    next(err);
  }
}

export function getRainfallCurve(req: Request, res: Response, next: NextFunction) {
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
        SUM(rainfall) as total_rainfall,
        MAX(rainfall_1h) as max_rainfall_1h,
        AVG(rainfall) as avg_rainfall
      FROM rainfall_records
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
