import { Request, Response, NextFunction } from 'express';
import { get, all, run } from '../database/connection';
import { success, paginate } from '../utils/response';
import { generateId, getCurrentTime } from '../utils/common';
import { AppError } from '../middlewares/errorHandler';

export function getAlerts(req: Request, res: Response, next: NextFunction) {
  try {
    const { 
      point_id, alert_type, alert_level, status, 
      keyword, start_time, end_time, page = 1, pageSize = 20 
    } = req.query;

    let sql = `
      SELECT a.*, mp.name as point_name, mp.code as point_code, mp.type as point_type
      FROM alerts a
      JOIN monitoring_points mp ON a.point_id = mp.id
      WHERE 1=1
    `;
    const params: any[] = [];

    if (point_id) {
      sql += ' AND a.point_id = ?';
      params.push(point_id);
    }
    if (alert_type) {
      sql += ' AND a.alert_type = ?';
      params.push(alert_type);
    }
    if (alert_level) {
      sql += ' AND a.alert_level = ?';
      params.push(alert_level);
    }
    if (status) {
      sql += ' AND a.status = ?';
      params.push(status);
    }
    if (keyword) {
      sql += ' AND (a.title LIKE ? OR a.content LIKE ?)';
      params.push(`%${keyword}%`, `%${keyword}%`);
    }
    if (start_time) {
      sql += ' AND a.report_time >= ?';
      params.push(start_time);
    }
    if (end_time) {
      sql += ' AND a.report_time <= ?';
      params.push(end_time);
    }

    const countSql = sql.replace('a.*, mp.name as point_name, mp.code as point_code, mp.type as point_type', 'COUNT(*) as total');
    const totalResult = get<any>(countSql, params);
    const total = totalResult?.total || 0;

    const offset = (Number(page) - 1) * Number(pageSize);
    sql += ' ORDER BY a.created_at DESC LIMIT ? OFFSET ?';
    params.push(Number(pageSize), offset);

    const list = all(sql, params);
    
    return paginate(res, list, total);
  } catch (err) {
    next(err);
  }
}

export function getAlert(req: Request, res: Response, next: NextFunction) {
  try {
    const { id } = req.params;
    
    const alert = get<any>(`
      SELECT a.*, mp.name as point_name, mp.code as point_code, mp.type as point_type,
             mp.location, mp.warning_water_level, mp.critical_water_level
      FROM alerts a
      JOIN monitoring_points mp ON a.point_id = mp.id
      WHERE a.id = ?
    `, [id]);

    if (!alert) {
      throw new AppError('告警不存在', 404, 404);
    }

    const operations = all(`
      SELECT * FROM alert_operations 
      WHERE alert_id = ? 
      ORDER BY created_at ASC
    `, [id]);

    return success(res, { ...alert, operations });
  } catch (err) {
    next(err);
  }
}

export function confirmAlert(req: Request, res: Response, next: NextFunction) {
  try {
    const { id } = req.params;
    const { operator, remark } = req.body;

    if (!operator) {
      throw new AppError('操作人不能为空', 400);
    }

    const alert = get('SELECT * FROM alerts WHERE id = ?', [id]);
    if (!alert) {
      throw new AppError('告警不存在', 404, 404);
    }

    const now = getCurrentTime();
    run(`
      UPDATE alerts 
      SET status = 'confirmed', confirmed_by = ?, confirmed_at = ?
      WHERE id = ?
    `, [operator, now, id]);

    const opId = generateId();
    run(`
      INSERT INTO alert_operations (id, alert_id, operation_type, operator, remark)
      VALUES (?, ?, 'confirm', ?, ?)
    `, [opId, id, operator, remark || '']);

    const updated = get('SELECT * FROM alerts WHERE id = ?', [id]);
    return success(res, updated, '确认成功');
  } catch (err) {
    next(err);
  }
}

export function assignAlert(req: Request, res: Response, next: NextFunction) {
  try {
    const { id } = req.params;
    const { assigned_to, operator, remark } = req.body;

    if (!operator || !assigned_to) {
      throw new AppError('操作人和转派人不能为空', 400);
    }

    const alert = get('SELECT * FROM alerts WHERE id = ?', [id]);
    if (!alert) {
      throw new AppError('告警不存在', 404, 404);
    }

    const now = getCurrentTime();
    run(`
      UPDATE alerts 
      SET status = 'assigned', assigned_to = ?, assigned_at = ?
      WHERE id = ?
    `, [assigned_to, now, id]);

    const opId = generateId();
    run(`
      INSERT INTO alert_operations (id, alert_id, operation_type, operator, remark)
      VALUES (?, ?, 'assign', ?, ?)
    `, [opId, id, operator, remark || `转派给${assigned_to}`]);

    const updated = get('SELECT * FROM alerts WHERE id = ?', [id]);
    return success(res, updated, '转派成功');
  } catch (err) {
    next(err);
  }
}

export function closeAlert(req: Request, res: Response, next: NextFunction) {
  try {
    const { id } = req.params;
    const { operator, close_reason } = req.body;

    if (!operator) {
      throw new AppError('操作人不能为空', 400);
    }

    const alert = get('SELECT * FROM alerts WHERE id = ?', [id]);
    if (!alert) {
      throw new AppError('告警不存在', 404, 404);
    }

    const now = getCurrentTime();
    run(`
      UPDATE alerts 
      SET status = 'closed', closed_by = ?, closed_at = ?, close_reason = ?
      WHERE id = ?
    `, [operator, now, close_reason || '', id]);

    const opId = generateId();
    run(`
      INSERT INTO alert_operations (id, alert_id, operation_type, operator, remark)
      VALUES (?, ?, 'close', ?, ?)
    `, [opId, id, operator, close_reason || '']);

    const updated = get('SELECT * FROM alerts WHERE id = ?', [id]);
    return success(res, updated, '关闭成功');
  } catch (err) {
    next(err);
  }
}

export function getAlertStatistics(req: Request, res: Response, next: NextFunction) {
  try {
    const { start_time, end_time, point_id } = req.query;

    let whereSql = 'WHERE 1=1';
    const params: any[] = [];

    if (start_time) {
      whereSql += ' AND report_time >= ?';
      params.push(start_time);
    }
    if (end_time) {
      whereSql += ' AND report_time <= ?';
      params.push(end_time);
    }
    if (point_id) {
      whereSql += ' AND point_id = ?';
      params.push(point_id);
    }

    const total = get<any>(`SELECT COUNT(*) as cnt FROM alerts ${whereSql}`, params)?.cnt || 0;
    const pending = get<any>(`SELECT COUNT(*) as cnt FROM alerts ${whereSql} AND status = 'pending'`, params)?.cnt || 0;
    const confirmed = get<any>(`SELECT COUNT(*) as cnt FROM alerts ${whereSql} AND status = 'confirmed'`, params)?.cnt || 0;
    const assigned = get<any>(`SELECT COUNT(*) as cnt FROM alerts ${whereSql} AND status = 'assigned'`, params)?.cnt || 0;
    const closed = get<any>(`SELECT COUNT(*) as cnt FROM alerts ${whereSql} AND status = 'closed'`, params)?.cnt || 0;

    const critical = get<any>(`SELECT COUNT(*) as cnt FROM alerts ${whereSql} AND alert_level = 'critical'`, params)?.cnt || 0;
    const warning = get<any>(`SELECT COUNT(*) as cnt FROM alerts ${whereSql} AND alert_level = 'warning'`, params)?.cnt || 0;

    const byType = all<any>(`
      SELECT alert_type, COUNT(*) as count 
      FROM alerts ${whereSql}
      GROUP BY alert_type
    `, params);

    return success(res, {
      total,
      pending,
      confirmed,
      assigned,
      closed,
      critical,
      warning,
      by_type: byType
    });
  } catch (err) {
    next(err);
  }
}
