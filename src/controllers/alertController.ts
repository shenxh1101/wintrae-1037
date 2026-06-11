import { Request, Response, NextFunction } from 'express';
import { get, all, run } from '../database/connection';
import { success, paginate } from '../utils/response';
import { generateId, getCurrentTime } from '../utils/common';
import { AppError } from '../middlewares/errorHandler';
import dayjs from 'dayjs';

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
             mp.location, mp.warning_water_level, mp.critical_water_level,
             mp.district, mp.responsibility_area, mp.person_in_charge, mp.contact_phone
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

    const timeline = buildAlertTimeline(alert, operations);

    let workOrder: any = null;
    if (alert.work_order_id) {
      workOrder = get<any>(`
        SELECT wo.*, mp.name as point_name, mp.person_in_charge
        FROM work_orders wo JOIN monitoring_points mp ON wo.point_id = mp.id
        WHERE wo.id = ?
      `, [alert.work_order_id]);
      if (workOrder) {
        workOrder.operations = all<any>(
          'SELECT * FROM work_order_operations WHERE work_order_id = ? ORDER BY created_at',
          [workOrder.id]
        );
      }
    }

    return success(res, { ...alert, operations, timeline, work_order: workOrder });
  } catch (err) {
    next(err);
  }
}

function buildAlertTimeline(alert: any, operations: any[]): any[] {
  const timeline: any[] = [];
  const typeConfig: Record<string, { title: string; icon: string; getDescription?: (op: any) => string }> = {
    create: { 
      title: '告警生成', 
      icon: 'alert',
      getDescription: (op) => op.remark || alert.content
    },
    confirm: { 
      title: '告警确认', 
      icon: 'check',
      getDescription: (op) => op.remark || `${op.operator} 已确认此告警`
    },
    assign: { 
      title: '告警转派', 
      icon: 'user',
      getDescription: (op) => op.remark || `${op.operator} 转派了此告警`
    },
    progress: { 
      title: '处理进展', 
      icon: 'progress',
      getDescription: (op) => op.remark
    },
    feedback: { 
      title: '现场反馈', 
      icon: 'location',
      getDescription: (op) => op.remark
    },
    auto_recover: { 
      title: '自动恢复', 
      icon: 'refresh',
      getDescription: (op) => op.remark
    },
    close: { 
      title: '告警关闭', 
      icon: 'close',
      getDescription: (op) => op.remark || '告警已处理完毕'
    }
  };

  timeline.push({
    id: `create-${alert.id}`,
    time: alert.created_at,
    type: 'create',
    title: typeConfig.create.title,
    description: alert.content,
    operator: 'system',
    icon: typeConfig.create.icon,
    seq: 0
  });

  operations.forEach((op, index) => {
    const config = typeConfig[op.operation_type];
    if (!config) return;
    
    timeline.push({
      id: op.id,
      time: op.created_at,
      type: op.operation_type,
      title: config.title,
      description: config.getDescription ? config.getDescription(op) : op.remark || '',
      operator: op.operator,
      icon: config.icon,
      seq: index + 1
    });
  });

  return timeline.sort((a, b) => {
    const timeDiff = new Date(a.time).getTime() - new Date(b.time).getTime();
    return timeDiff !== 0 ? timeDiff : a.seq - b.seq;
  });
}

export function addProgress(req: Request, res: Response, next: NextFunction) {
  try {
    const { id } = req.params;
    const { operator, remark, progress_type } = req.body;

    if (!operator || !remark) {
      throw new AppError('操作人和处理进展内容不能为空', 400);
    }

    const alert = get('SELECT * FROM alerts WHERE id = ?', [id]);
    if (!alert) {
      throw new AppError('告警不存在', 404, 404);
    }

    if (alert.status === 'closed') {
      throw new AppError('告警已关闭，无法添加处理进展', 400);
    }

    const opType = progress_type === 'feedback' ? 'feedback' : 'progress';
    const opId = generateId();
    run(`
      INSERT INTO alert_operations (id, alert_id, operation_type, operator, remark)
      VALUES (?, ?, ?, ?, ?)
    `, [opId, id, opType, operator, remark]);

    const operations = all(`
      SELECT * FROM alert_operations 
      WHERE alert_id = ? 
      ORDER BY created_at ASC
    `, [id]);

    const updatedAlert = get<any>(`
      SELECT a.*, mp.name as point_name, mp.code as point_code, mp.type as point_type
      FROM alerts a
      JOIN monitoring_points mp ON a.point_id = mp.id
      WHERE a.id = ?
    `, [id]);

    const timeline = buildAlertTimeline(updatedAlert, operations);

    return success(res, { 
      ...updatedAlert, 
      operations, 
      timeline 
    }, opType === 'feedback' ? '现场反馈已添加' : '处理进展已添加');
  } catch (err) {
    next(err);
  }
}

export function getAlertOperations(req: Request, res: Response, next: NextFunction) {
  try {
    const { id } = req.params;

    const alert = get('SELECT id FROM alerts WHERE id = ?', [id]);
    if (!alert) {
      throw new AppError('告警不存在', 404, 404);
    }

    const operations = all(`
      SELECT * FROM alert_operations 
      WHERE alert_id = ? 
      ORDER BY created_at DESC
    `, [id]);

    return success(res, operations);
  } catch (err) {
    next(err);
  }
}

export function confirmAlert(req: Request, res: Response, next: NextFunction) {
  try {
    const { id } = req.params;
    const { operator, confirmed_by, remark, auto_create_work_order, work_order_assignee, expected_finish_hours } = req.body;
    const op = operator || confirmed_by;

    if (!op) {
      throw new AppError('操作人不能为空', 400);
    }

    const alert = get<any>('SELECT * FROM alerts WHERE id = ?', [id]);
    if (!alert) {
      throw new AppError('告警不存在', 404, 404);
    }

    const now = getCurrentTime();
    run(`
      UPDATE alerts 
      SET status = 'confirmed', confirmed_by = ?, confirmed_at = ?
      WHERE id = ?
    `, [op, now, id]);

    const opId = generateId();
    run(`
      INSERT INTO alert_operations (id, alert_id, operation_type, operator, remark)
      VALUES (?, ?, 'confirm', ?, ?)
    `, [opId, id, op, remark || '']);

    let createdWorkOrder: any = null;
    if (auto_create_work_order === true && !alert.work_order_id) {
      const woId = generateId();
      const woTitle = `[${alert.alert_level === 'critical' ? '紧急' : '预警'}] ${alert.title}`;
      const expectedFinish = expected_finish_hours
        ? dayjs(now).add(Number(expected_finish_hours), 'hour').format('YYYY-MM-DD HH:mm:ss')
        : null;
      const woStatus = work_order_assignee ? 'assigned' : 'created';

      run(`INSERT INTO work_orders
          (id, alert_id, point_id, title, description, work_order_type, priority,
           status, creator, assignee, assigned_at, expected_finish_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [woId, alert.id, alert.point_id, woTitle, alert.content,
          alert.alert_type === 'device_offline' ? 'device_maintenance' : 'emergency_response',
          alert.alert_level === 'critical' ? 'urgent' : 'high',
          woStatus, op, work_order_assignee || null,
          work_order_assignee ? now : null, expectedFinish]);

      run(`UPDATE alerts SET work_order_id = ? WHERE id = ?`, [woId, alert.id]);

      run(`INSERT INTO work_order_operations (id, work_order_id, operation_type, operator, remark)
           VALUES (?, ?, 'create', ?, ?)`,
        [generateId(), woId, op, `告警确认后自动生成工单：${woTitle}`]);
      if (work_order_assignee) {
        run(`INSERT INTO work_order_operations (id, work_order_id, operation_type, operator, remark)
             VALUES (?, ?, 'assign', ?, ?)`,
          [generateId(), woId, op, `确认时自动派工给 ${work_order_assignee}`]);
      }
      run(`INSERT INTO alert_operations (id, alert_id, operation_type, operator, remark)
           VALUES (?, ?, 'assign', ?, ?)`,
        [generateId(), alert.id, op, `已自动生成关联工单：${woTitle}`]);

      createdWorkOrder = get('SELECT * FROM work_orders WHERE id = ?', [woId]);
    }

    const updated = get<any>('SELECT * FROM alerts WHERE id = ?', [id]);
    return success(res, { ...updated, created_work_order: createdWorkOrder }, '确认成功');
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
