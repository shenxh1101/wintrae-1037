import { Request, Response, NextFunction } from 'express';
import { get, all, run } from '../database/connection';
import { success, paginate } from '../utils/response';
import { generateId, getCurrentTime } from '../utils/common';
import { AppError } from '../middlewares/errorHandler';

export function syncGateStatus(req: Request, res: Response, next: NextFunction) {
  try {
    const { point_id, gate_no, opening, status, flow_rate, report_time, device_code } = req.body;

    if (!point_id || !gate_no || opening === undefined || !status) {
      throw new AppError('监测点ID、闸门编号、开度和状态不能为空', 400);
    }

    const point = get<any>('SELECT id, name FROM monitoring_points WHERE id = ?', [point_id]);
    if (!point) {
      throw new AppError('监测点不存在', 404, 404);
    }

    const id = generateId();
    const reportTime = report_time || getCurrentTime();

    run(`
      INSERT INTO gate_status_records 
        (id, point_id, gate_no, opening, status, flow_rate, report_time, device_code)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `, [id, point_id, gate_no, opening, status, flow_rate || null, reportTime, device_code || null]);

    run(`
      UPDATE monitoring_points 
      SET device_status = 'online', last_report_time = ?
      WHERE id = ?
    `, [reportTime, point_id]);

    const record = get('SELECT * FROM gate_status_records WHERE id = ?', [id]);
    return success(res, record, '同步成功');
  } catch (err) {
    next(err);
  }
}

export function batchSyncGateStatus(req: Request, res: Response, next: NextFunction) {
  try {
    const { point_id, gates, report_time, device_code } = req.body;

    if (!point_id || !Array.isArray(gates) || gates.length === 0) {
      throw new AppError('监测点ID和闸门列表不能为空', 400);
    }

    const point = get<any>('SELECT id, name FROM monitoring_points WHERE id = ?', [point_id]);
    if (!point) {
      throw new AppError('监测点不存在', 404, 404);
    }

    const reportTime = report_time || getCurrentTime();
    const results: any[] = [];

    for (const gate of gates) {
      const id = generateId();
      run(`
        INSERT INTO gate_status_records 
          (id, point_id, gate_no, opening, status, flow_rate, report_time, device_code)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `, [
        id, point_id, gate.gate_no, gate.opening, gate.status,
        gate.flow_rate || null, reportTime, device_code || null
      ]);
      results.push(get('SELECT * FROM gate_status_records WHERE id = ?', [id]));
    }

    run(`
      UPDATE monitoring_points 
      SET device_status = 'online', last_report_time = ?
      WHERE id = ?
    `, [reportTime, point_id]);

    return success(res, results, '批量同步成功');
  } catch (err) {
    next(err);
  }
}

export function getLatestGateStatus(req: Request, res: Response, next: NextFunction) {
  try {
    const { point_id } = req.params;
    
    const records = all<any>(`
      SELECT gsr.*, mp.name as point_name, mp.code as point_code
      FROM gate_status_records gsr
      JOIN monitoring_points mp ON gsr.point_id = mp.id
      WHERE gsr.point_id = ?
      ORDER BY gsr.report_time DESC
    `, [point_id]);

    const latestGates = new Map<string, any>();
    for (const record of records) {
      if (!latestGates.has(record.gate_no)) {
        latestGates.set(record.gate_no, record);
      }
    }

    return success(res, Array.from(latestGates.values()));
  } catch (err) {
    next(err);
  }
}

export function getGateHistory(req: Request, res: Response, next: NextFunction) {
  try {
    const { point_id } = req.params;
    const { gate_no, start_time, end_time, page = 1, pageSize = 100 } = req.query;

    let sql = `
      SELECT gsr.*, mp.name as point_name, mp.code as point_code
      FROM gate_status_records gsr
      JOIN monitoring_points mp ON gsr.point_id = mp.id
      WHERE gsr.point_id = ?
    `;
    const params: any[] = [point_id];

    if (gate_no) {
      sql += ' AND gsr.gate_no = ?';
      params.push(gate_no);
    }
    if (start_time) {
      sql += ' AND gsr.report_time >= ?';
      params.push(start_time);
    }
    if (end_time) {
      sql += ' AND gsr.report_time <= ?';
      params.push(end_time);
    }

    const countSql = sql.replace('gsr.*, mp.name as point_name, mp.code as point_code', 'COUNT(*) as total');
    const totalResult = get<any>(countSql, params);
    const total = totalResult?.total || 0;

    const offset = (Number(page) - 1) * Number(pageSize);
    sql += ' ORDER BY gsr.report_time DESC LIMIT ? OFFSET ?';
    params.push(Number(pageSize), offset);

    const list = all(sql, params);
    
    return paginate(res, list, total);
  } catch (err) {
    next(err);
  }
}
