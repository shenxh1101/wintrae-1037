import { Request, Response, NextFunction } from 'express';
import { get, all, run } from '../database/connection';
import { success, paginate } from '../utils/response';
import { generateId, getCurrentTime } from '../utils/common';
import { AppError } from '../middlewares/errorHandler';
import dayjs from 'dayjs';

const WORK_ORDER_STATUS = ['created', 'assigned', 'in_progress', 'resolved', 'accepted', 'closed'];
const OPERATION_TYPES = ['create', 'assign', 'start', 'resolve', 'accept', 'close', 'update'];

function addWorkOrderOperation(workOrderId: string, operationType: string, operator: string, remark?: string) {
  run(`INSERT INTO work_order_operations (id, work_order_id, operation_type, operator, remark)
       VALUES (?, ?, ?, ?, ?)`,
    [generateId(), workOrderId, operationType, operator, remark || null]);
}

export function createWorkOrder(req: Request, res: Response, next: NextFunction) {
  try {
    const {
      alert_id, point_id, title, description, work_order_type,
      priority, creator, assignee, expected_finish_hours, expected_finish_at
    } = req.body;

    if (!point_id || !title || !work_order_type || !creator) {
      throw new AppError('监测点ID、标题、工单类型、创建人不能为空', 400);
    }

    const point = get<any>('SELECT id, name FROM monitoring_points WHERE id = ?', [point_id]);
    if (!point) {
      throw new AppError('监测点不存在', 404, 404);
    }

    let linkedAlert = null;
    if (alert_id) {
      linkedAlert = get<any>('SELECT id, status, work_order_id FROM alerts WHERE id = ?', [alert_id]);
      if (!linkedAlert) {
        throw new AppError('关联告警不存在', 404, 404);
      }
      if (linkedAlert.work_order_id) {
        throw new AppError('该告警已关联工单，请勿重复生成', 400);
      }
    }

    const id = generateId();
    const now = getCurrentTime();
    const expectedFinish = expected_finish_at
      ? expected_finish_at
      : (expected_finish_hours
        ? dayjs(now).add(Number(expected_finish_hours), 'hour').format('YYYY-MM-DD HH:mm:ss')
        : null);
    const initStatus = assignee ? 'assigned' : 'created';

    run(`INSERT INTO work_orders
        (id, alert_id, point_id, title, description, work_order_type, priority,
         status, creator, assignee, assigned_at, expected_finish_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, alert_id || null, point_id, title, description || null, work_order_type,
        priority || 'normal', initStatus, creator, assignee || null,
        assignee ? now : null, expectedFinish]);

    addWorkOrderOperation(id, 'create', creator, description || `创建工单：${title}`);

    if (assignee) {
      addWorkOrderOperation(id, 'assign', creator, `派工给 ${assignee}`);
    }

    if (alert_id) {
      run(`UPDATE alerts SET work_order_id = ? WHERE id = ?`, [id, alert_id]);
      run(`INSERT INTO alert_operations (id, alert_id, operation_type, operator, remark)
           VALUES (?, ?, 'assign', ?, ?)`,
        [generateId(), alert_id, creator, `已生成关联工单：${title}`]);
    }

    const workOrder = get<any>('SELECT wo.*, mp.name as point_name, mp.code as point_code, mp.type as point_type, mp.district, mp.responsibility_area, mp.person_in_charge FROM work_orders wo JOIN monitoring_points mp ON wo.point_id = mp.id WHERE wo.id = ?', [id]);
    return success(res, workOrder, '工单创建成功');
  } catch (err) {
    next(err);
  }
}

export function getWorkOrders(req: Request, res: Response, next: NextFunction) {
  try {
    const {
      point_id, alert_id, status, priority, work_order_type,
      assignee, creator, overdue, page = 1, pageSize = 20
    } = req.query;

    let sql = `SELECT wo.*, mp.name as point_name, mp.code as point_code, mp.type as point_type,
               mp.district, mp.responsibility_area, mp.person_in_charge
               FROM work_orders wo
               JOIN monitoring_points mp ON wo.point_id = mp.id
               WHERE 1=1`;
    const params: any[] = [];

    if (point_id) { sql += ' AND wo.point_id = ?'; params.push(point_id); }
    if (alert_id) { sql += ' AND wo.alert_id = ?'; params.push(alert_id); }
    if (status) { sql += ' AND wo.status = ?'; params.push(status); }
    if (priority) { sql += ' AND wo.priority = ?'; params.push(priority); }
    if (work_order_type) { sql += ' AND wo.work_order_type = ?'; params.push(work_order_type); }
    if (assignee) { sql += ' AND wo.assignee = ?'; params.push(assignee); }
    if (creator) { sql += ' AND wo.creator = ?'; params.push(creator); }
    if (overdue === 'true') {
      sql += " AND wo.expected_finish_at IS NOT NULL AND wo.expected_finish_at < datetime('now','localtime') AND wo.status NOT IN ('accepted','closed')";
    }

    const countSql = sql.replace('wo.*, mp.name as point_name, mp.code as point_code, mp.type as point_type, mp.district, mp.responsibility_area, mp.person_in_charge', 'COUNT(*) as total');
    const total = get<any>(countSql, params)?.total || 0;

    sql += ' ORDER BY wo.created_at DESC LIMIT ? OFFSET ?';
    const offset = (Number(page) - 1) * Number(pageSize);
    params.push(Number(pageSize), offset);
    const list = all(sql, params);

    const enriched = list.map((wo: any) => {
      const overdue = wo.expected_finish_at && !['accepted', 'closed'].includes(wo.status)
        && dayjs(wo.expected_finish_at).isBefore(dayjs())
        ? true : false;
      return { ...wo, is_overdue: overdue };
    });

    return paginate(res, enriched, total);
  } catch (err) {
    next(err);
  }
}

export function getWorkOrder(req: Request, res: Response, next: NextFunction) {
  try {
    const { id } = req.params;
    const wo = get<any>(`
      SELECT wo.*, mp.name as point_name, mp.code as point_code, mp.type as point_type,
             mp.district, mp.responsibility_area, mp.person_in_charge, mp.contact_phone
      FROM work_orders wo
      JOIN monitoring_points mp ON wo.point_id = mp.id
      WHERE wo.id = ?
    `, [id]);
    if (!wo) {
      throw new AppError('工单不存在', 404, 404);
    }

    const operations = all<any>(`SELECT * FROM work_order_operations WHERE work_order_id = ? ORDER BY created_at, id`, [id]);

    wo.is_overdue = wo.expected_finish_at && !['accepted', 'closed'].includes(wo.status)
      && dayjs(wo.expected_finish_at).isBefore(dayjs())
      ? true : false;

    if (wo.alert_id) {
      wo.alert = get<any>(`
        SELECT a.*, mp.name as point_name
        FROM alerts a JOIN monitoring_points mp ON a.point_id = mp.id
        WHERE a.id = ?
      `, [wo.alert_id]);
    }

    return success(res, { ...wo, operations });
  } catch (err) {
    next(err);
  }
}

export function updateWorkOrder(req: Request, res: Response, next: NextFunction) {
  try {
    const { id } = req.params;
    const { title, description, priority, expected_finish_at, assignee } = req.body;

    const existing = get('SELECT id FROM work_orders WHERE id = ?', [id]);
    if (!existing) throw new AppError('工单不存在', 404, 404);

    const fields: string[] = [];
    const values: any[] = [];
    if (title !== undefined) { fields.push('title = ?'); values.push(title); }
    if (description !== undefined) { fields.push('description = ?'); values.push(description); }
    if (priority !== undefined) { fields.push('priority = ?'); values.push(priority); }
    if (expected_finish_at !== undefined) { fields.push('expected_finish_at = ?'); values.push(expected_finish_at); }
    if (assignee !== undefined) { fields.push('assignee = ?'); values.push(assignee); }

    if (fields.length > 0) {
      fields.push("updated_at = datetime('now', 'localtime')");
      values.push(id);
      run(`UPDATE work_orders SET ${fields.join(', ')} WHERE id = ?`, values);
    }

    const wo = get('SELECT * FROM work_orders WHERE id = ?', [id]);
    return success(res, wo, '更新成功');
  } catch (err) {
    next(err);
  }
}

export function assignWorkOrder(req: Request, res: Response, next: NextFunction) {
  try {
    const { id } = req.params;
    const { assignee, operator, expected_finish_hours, expected_finish_at, remark } = req.body;
    if (!assignee || !operator) throw new AppError('处理人和操作人不能为空', 400);

    const wo = get<any>('SELECT * FROM work_orders WHERE id = ?', [id]);
    if (!wo) throw new AppError('工单不存在', 404, 404);

    const now = getCurrentTime();
    const expectedFinish = expected_finish_at
      ? expected_finish_at
      : (expected_finish_hours
        ? dayjs(now).add(Number(expected_finish_hours), 'hour').format('YYYY-MM-DD HH:mm:ss')
        : wo.expected_finish_at);

    run(`UPDATE work_orders SET status='assigned', assignee=?, assigned_at=?,
         expected_finish_at=?, updated_at=? WHERE id=?`,
      [assignee, now, expectedFinish, now, id]);

    const opRemark = remark || `${operator} 派工给 ${assignee}` + (expected_finish_hours ? `，预计 ${expected_finish_hours} 小时内处理` : '');
    addWorkOrderOperation(id, 'assign', operator, opRemark);

    const updated = get('SELECT * FROM work_orders WHERE id = ?', [id]);
    return success(res, updated, '派工成功');
  } catch (err) {
    next(err);
  }
}

export function startWorkOrder(req: Request, res: Response, next: NextFunction) {
  try {
    const { id } = req.params;
    const { operator, remark } = req.body;
    if (!operator) throw new AppError('操作人不能为空', 400);

    const wo = get<any>('SELECT id FROM work_orders WHERE id = ?', [id]);
    if (!wo) throw new AppError('工单不存在', 404, 404);

    run(`UPDATE work_orders SET status='in_progress', updated_at=datetime('now','localtime') WHERE id=?`, [id]);
    addWorkOrderOperation(id, 'start', operator, remark || '开始现场处理');

    const updated = get('SELECT * FROM work_orders WHERE id = ?', [id]);
    return success(res, updated, '已开始处理');
  } catch (err) {
    next(err);
  }
}

export function resolveWorkOrder(req: Request, res: Response, next: NextFunction) {
  try {
    const { id } = req.params;
    const { operator, site_result, remark } = req.body;
    if (!operator || !site_result) throw new AppError('操作人和现场处理结果不能为空', 400);

    const wo = get<any>('SELECT id FROM work_orders WHERE id = ?', [id]);
    if (!wo) throw new AppError('工单不存在', 404, 404);

    const now = getCurrentTime();
    run(`UPDATE work_orders SET status='resolved', site_result=?, actual_finish_at=?,
         updated_at=? WHERE id=?`,
      [site_result, now, now, id]);

    addWorkOrderOperation(id, 'resolve', operator, remark || `现场处理完成：${site_result}`);

    const updated = get('SELECT * FROM work_orders WHERE id = ?', [id]);
    return success(res, updated, '现场处理完成');
  } catch (err) {
    next(err);
  }
}

export function acceptWorkOrder(req: Request, res: Response, next: NextFunction) {
  try {
    const { id } = req.params;
    const { operator, acceptance_result, remark, close_alert } = req.body;
    if (!operator || !acceptance_result) throw new AppError('操作人和验收结果不能为空', 400);

    const wo = get<any>('SELECT id, alert_id FROM work_orders WHERE id = ?', [id]);
    if (!wo) throw new AppError('工单不存在', 404, 404);

    const now = getCurrentTime();
    const isAccepted = acceptance_result === 'pass';
    run(`UPDATE work_orders SET status=?, acceptance_result=?, accepted_by=?, accepted_at=?, updated_at=? WHERE id=?`,
      [isAccepted ? 'accepted' : 'in_progress', acceptance_result, operator, now, now, id]);

    addWorkOrderOperation(id, 'accept', operator,
      remark || (isAccepted ? `验收通过：${acceptance_result}` : `验收不通过，需重新处理：${acceptance_result}`));

    if (isAccepted && wo.alert_id && close_alert !== false) {
      run(`UPDATE alerts SET status='closed', closed_by=?, closed_at=?, close_reason=? WHERE id=? AND status IN ('pending','confirmed','assigned')`,
        [operator, now, `工单验收通过，关联告警关闭：${acceptance_result}`, wo.alert_id]);
      run(`INSERT INTO alert_operations (id, alert_id, operation_type, operator, remark)
           VALUES (?, ?, 'close', ?, ?)`,
        [generateId(), wo.alert_id, operator, '工单验收通过，告警自动关闭']);
    }

    const updated = get('SELECT * FROM work_orders WHERE id = ?', [id]);
    return success(res, updated, isAccepted ? '验收通过' : '验收不通过，已退回处理');
  } catch (err) {
    next(err);
  }
}

export function closeWorkOrder(req: Request, res: Response, next: NextFunction) {
  try {
    const { id } = req.params;
    const { operator, remark } = req.body;
    if (!operator) throw new AppError('操作人不能为空', 400);

    const wo = get<any>('SELECT id FROM work_orders WHERE id = ?', [id]);
    if (!wo) throw new AppError('工单不存在', 404, 404);

    run(`UPDATE work_orders SET status='closed', updated_at=datetime('now','localtime') WHERE id=?`, [id]);
    addWorkOrderOperation(id, 'close', operator, remark || '工单已关闭');

    const updated = get('SELECT * FROM work_orders WHERE id = ?', [id]);
    return success(res, updated, '工单已关闭');
  } catch (err) {
    next(err);
  }
}

export function getWorkOrderStatistics(req: Request, res: Response, next: NextFunction) {
  try {
    const { point_id, start_time, end_time } = req.query;
    let sql = 'SELECT * FROM work_orders WHERE 1=1';
    const params: any[] = [];
    if (point_id) { sql += ' AND point_id = ?'; params.push(point_id); }
    if (start_time) { sql += ' AND created_at >= ?'; params.push(start_time); }
    if (end_time) { sql += ' AND created_at <= ?'; params.push(end_time); }

    const rows = all<any>(sql, params);
    const stats = {
      total: rows.length,
      created: rows.filter(r => r.status === 'created').length,
      assigned: rows.filter(r => r.status === 'assigned').length,
      in_progress: rows.filter(r => r.status === 'in_progress').length,
      resolved: rows.filter(r => r.status === 'resolved').length,
      accepted: rows.filter(r => r.status === 'accepted').length,
      closed: rows.filter(r => r.status === 'closed').length,
      overdue: rows.filter(r => r.expected_finish_at
        && !['accepted', 'closed'].includes(r.status)
        && dayjs(r.expected_finish_at).isBefore(dayjs())).length
    };
    return success(res, stats);
  } catch (err) {
    next(err);
  }
}

function computeWorkOrderSla(wo: any, ops: any[]) {
  const opsSorted = [...ops].sort((a: any, b: any) =>
    dayjs(a.created_at).valueOf() - dayjs(b.created_at).valueOf());
  const opMap = new Map<string, any[]>();
  opsSorted.forEach((op: any) => {
    if (!opMap.has(op.operation_type)) opMap.set(op.operation_type, []);
    opMap.get(op.operation_type)!.push(op);
  });

  const assigns = opMap.get('assign') || [];
  const starts = opMap.get('start') || [];
  const resolves = opMap.get('resolve') || [];
  const accepts = opMap.get('accept') || [];

  const firstAssign = assigns[0]?.created_at || wo.assigned_at || wo.created_at;
  const firstStart = starts[0]?.created_at;
  const firstResolve = resolves[0]?.created_at;
  const lastAccept = accepts[accepts.length - 1]?.created_at;
  const finishTime = wo.actual_finish_at || firstResolve || lastAccept;

  const responseMinutes = firstStart && firstAssign
    ? Math.max(0, dayjs(firstStart).diff(dayjs(firstAssign), 'minute'))
    : null;

  const handleMinutes = firstResolve && firstStart
    ? Math.max(0, dayjs(firstResolve).diff(dayjs(firstStart), 'minute'))
    : null;

  const totalMinutes = finishTime
    ? Math.max(0, dayjs(finishTime).diff(dayjs(wo.created_at), 'minute'))
    : null;

  const isOverdue = wo.expected_finish_at
    ? dayjs(wo.expected_finish_at).isBefore(dayjs(finishTime || undefined))
    : false;

  const reworkCount = accepts.filter((a: any) => a.remark?.includes('不通过') || a.remark?.includes('重新')).length
    + (starts.length > 1 ? starts.length - 1 : 0);

  const isCompleted = ['accepted', 'closed'].includes(wo.status);

  return {
    work_order_id: wo.id,
    priority: wo.priority,
    status: wo.status,
    assignee: wo.assignee,
    point_id: wo.point_id,
    created_at: wo.created_at,
    expected_finish_at: wo.expected_finish_at,
    actual_finish_at: finishTime,
    response_minutes: responseMinutes,
    handle_minutes: handleMinutes,
    total_minutes: totalMinutes,
    is_overdue: isOverdue,
    rework_count: reworkCount,
    is_completed: isCompleted
  };
}

export function getWorkOrderSla(req: Request, res: Response, next: NextFunction) {
  try {
    const { point_id, district, responsibility_area, assignee, priority, start_time, end_time, group_by } = req.query;

    let baseSQL = `
      SELECT wo.*, mp.district, mp.responsibility_area, mp.name as point_name, mp.type as point_type, mp.person_in_charge
      FROM work_orders wo
      JOIN monitoring_points mp ON wo.point_id = mp.id
      WHERE 1=1
    `;
    const params: any[] = [];
    if (point_id) { baseSQL += ' AND wo.point_id = ?'; params.push(point_id); }
    if (district) { baseSQL += ' AND mp.district = ?'; params.push(district); }
    if (responsibility_area) { baseSQL += ' AND mp.responsibility_area = ?'; params.push(responsibility_area); }
    if (assignee) { baseSQL += ' AND wo.assignee = ?'; params.push(assignee); }
    if (priority) { baseSQL += ' AND wo.priority = ?'; params.push(priority); }
    if (start_time) { baseSQL += ' AND wo.created_at >= ?'; params.push(start_time); }
    if (end_time) { baseSQL += ' AND wo.created_at <= ?'; params.push(end_time); }

    const workOrders = all<any>(baseSQL, params);
    const woIds = workOrders.map((w: any) => w.id);

    let allOps: any[] = [];
    if (woIds.length > 0) {
      const placeholders = woIds.map(() => '?').join(',');
      allOps = all<any>(
        `SELECT * FROM work_order_operations WHERE work_order_id IN (${placeholders})`,
        woIds
      );
    }
    const opsByWoId = new Map<string, any[]>();
    allOps.forEach((op: any) => {
      if (!opsByWoId.has(op.work_order_id)) opsByWoId.set(op.work_order_id, []);
      opsByWoId.get(op.work_order_id)!.push(op);
    });

    const slaList = workOrders.map((wo: any) =>
      computeWorkOrderSla(wo, opsByWoId.get(wo.id) || []));

    if (!group_by) {
      const completed = slaList.filter(s => s.is_completed);
      const avg = (arr: (number | null)[]) => {
        const valid = arr.filter(v => v !== null) as number[];
        return valid.length > 0 ? Math.round(valid.reduce((a, b) => a + b, 0) / valid.length) : 0;
      };
      const summary = {
        total: slaList.length,
        completed: completed.length,
        completion_rate: slaList.length > 0
          ? Math.round((completed.length / slaList.length) * 100) : 0,
        overdue_count: slaList.filter(s => s.is_overdue).length,
        overdue_rate: completed.length > 0
          ? Math.round((slaList.filter(s => s.is_overdue).length / completed.length) * 100) : 0,
        avg_response_minutes: avg(slaList.map(s => s.response_minutes)),
        avg_handle_minutes: avg(slaList.map(s => s.handle_minutes)),
        avg_total_minutes: avg(slaList.map(s => s.total_minutes)),
        total_rework_count: slaList.reduce((sum, s) => sum + s.rework_count, 0)
      };
      return success(res, { summary, sla_list: slaList });
    }

    const groupKey = group_by as string;
    const groups = new Map<string, any[]>();
    slaList.forEach(sla => {
      const wo = workOrders.find((w: any) => w.id === sla.work_order_id);
      let key = '';
      if (groupKey === 'point') key = wo.point_id + '|' + wo.point_name;
      else if (groupKey === 'district') key = wo.district || '未设置';
      else if (groupKey === 'area') key = wo.responsibility_area || '未设置';
      else if (groupKey === 'assignee') key = wo.assignee || '未分配';
      else if (groupKey === 'priority') key = sla.priority;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(sla);
    });

    const avg = (arr: (number | null)[]) => {
      const valid = arr.filter(v => v !== null) as number[];
      return valid.length > 0 ? Math.round(valid.reduce((a, b) => a + b, 0) / valid.length) : 0;
    };

    const ranked = Array.from(groups.entries()).map(([key, items]) => {
      const completed = items.filter(s => s.is_completed);
      const [id, name] = key.split('|');
      return {
        group_key: groupKey === 'point' ? id : key,
        group_name: groupKey === 'point' ? name : key,
        total: items.length,
        completed: completed.length,
        completion_rate: items.length > 0 ? Math.round((completed.length / items.length) * 100) : 0,
        overdue_count: items.filter(s => s.is_overdue).length,
        overdue_rate: completed.length > 0 ? Math.round((items.filter(s => s.is_overdue).length / completed.length) * 100) : 0,
        avg_response_minutes: avg(items.map(s => s.response_minutes)),
        avg_handle_minutes: avg(items.map(s => s.handle_minutes)),
        avg_total_minutes: avg(items.map(s => s.total_minutes)),
        total_rework_count: items.reduce((sum, s) => sum + s.rework_count, 0)
      };
    }).sort((a, b) => b.overdue_rate - a.overdue_rate || b.total - a.total);

    return success(res, { group_by: groupKey, ranked_groups: ranked });
  } catch (err) {
    next(err);
  }
}
