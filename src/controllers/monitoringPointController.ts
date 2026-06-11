import { Request, Response, NextFunction } from 'express';
import { get, all, run } from '../database/connection';
import { success, paginate } from '../utils/response';
import { generateId, buildWhereClause } from '../utils/common';
import { AppError } from '../middlewares/errorHandler';
import { getDeviceHealth, getAllDevicesHealth, getDeviceHealthTrend, getAllDevicesHealthTrend, getDeviceHealthPrediction, getHighRiskDevices } from '../services/deviceMonitor';

export function getMonitoringPoints(req: Request, res: Response, next: NextFunction) {
  try {
    const { type, category, status, keyword, is_drill, page = 1, pageSize = 20 } = req.query;
    
    let sql = 'SELECT * FROM monitoring_points WHERE 1=1';
    const params: any[] = [];

    if (is_drill === undefined || is_drill === 'false' || is_drill === '0') {
      sql += ' AND is_drill = 0';
    } else if (is_drill === 'true' || is_drill === '1') {
      sql += ' AND is_drill = 1';
    }

    if (type) {
      sql += ' AND type = ?';
      params.push(type);
    }
    if (category) {
      sql += ' AND category = ?';
      params.push(category);
    }
    if (status) {
      sql += ' AND status = ?';
      params.push(status);
    }
    if (keyword) {
      sql += ' AND (name LIKE ? OR code LIKE ?)';
      params.push(`%${keyword}%`, `%${keyword}%`);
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

export function getMonitoringPoint(req: Request, res: Response, next: NextFunction) {
  try {
    const { id } = req.params;
    const point = get('SELECT * FROM monitoring_points WHERE id = ?', [id]);
    
    if (!point) {
      throw new AppError('监测点不存在', 404, 404);
    }

    return success(res, point);
  } catch (err) {
    next(err);
  }
}

export function createMonitoringPoint(req: Request, res: Response, next: NextFunction) {
  try {
    const { 
      name, code, type, category, location, longitude, latitude,
      warning_water_level, critical_water_level, normal_water_level,
      warning_rainfall, description, district, responsibility_area,
      person_in_charge, contact_phone
    } = req.body;

    if (!name || !code || !type) {
      throw new AppError('名称、编码和类型不能为空', 400);
    }

    const existing = get('SELECT id FROM monitoring_points WHERE code = ?', [code]);
    if (existing) {
      throw new AppError('监测点编码已存在', 400);
    }

    const id = generateId();
    run(`
      INSERT INTO monitoring_points 
        (id, name, code, type, category, location, longitude, latitude,
         warning_water_level, critical_water_level, normal_water_level,
         warning_rainfall, description, district, responsibility_area,
         person_in_charge, contact_phone)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, [
      id, name, code, type, category || 'medium', location || '',
      longitude || null, latitude || null,
      warning_water_level || null, critical_water_level || null,
      normal_water_level || null, warning_rainfall || 50,
      description || '', district || null, responsibility_area || null,
      person_in_charge || null, contact_phone || null
    ]);

    const point = get('SELECT * FROM monitoring_points WHERE id = ?', [id]);
    return success(res, point, '创建成功');
  } catch (err) {
    next(err);
  }
}

export function updateMonitoringPoint(req: Request, res: Response, next: NextFunction) {
  try {
    const { id } = req.params;
    const { 
      name, type, category, location, longitude, latitude,
      warning_water_level, critical_water_level, normal_water_level,
      warning_rainfall, status, device_status, description,
      district, responsibility_area, person_in_charge, contact_phone
    } = req.body;

    const existing = get('SELECT id FROM monitoring_points WHERE id = ?', [id]);
    if (!existing) {
      throw new AppError('监测点不存在', 404, 404);
    }

    const fields: string[] = [];
    const values: any[] = [];

    const fieldMap: Record<string, any> = {
      name, type, category, location, longitude, latitude,
      warning_water_level, critical_water_level, normal_water_level,
      warning_rainfall, status, device_status, description,
      district, responsibility_area, person_in_charge, contact_phone
    };

    for (const [key, value] of Object.entries(fieldMap)) {
      if (value !== undefined) {
        fields.push(`${key} = ?`);
        values.push(value);
      }
    }

    if (fields.length > 0) {
      fields.push("updated_at = datetime('now', 'localtime')");
      const sql = `UPDATE monitoring_points SET ${fields.join(', ')} WHERE id = ?`;
      values.push(id);
      run(sql, values);
    }

    const point = get('SELECT * FROM monitoring_points WHERE id = ?', [id]);
    return success(res, point, '更新成功');
  } catch (err) {
    next(err);
  }
}

export function deleteMonitoringPoint(req: Request, res: Response, next: NextFunction) {
  try {
    const { id } = req.params;
    
    const existing = get('SELECT id FROM monitoring_points WHERE id = ?', [id]);
    if (!existing) {
      throw new AppError('监测点不存在', 404, 404);
    }

    run('DELETE FROM monitoring_points WHERE id = ?', [id]);
    return success(res, null, '删除成功');
  } catch (err) {
    next(err);
  }
}

export function getDeviceStatus(req: Request, res: Response, next: NextFunction) {
  try {
    const { point_ids } = req.query;
    
    let sql = 'SELECT id, name, code, type, device_status, last_report_time FROM monitoring_points';
    const params: any[] = [];

    if (point_ids && typeof point_ids === 'string') {
      const ids = point_ids.split(',');
      const placeholders = ids.map(() => '?').join(',');
      sql += ` WHERE id IN (${placeholders})`;
      params.push(...ids);
    }

    sql += ' ORDER BY type, name';
    const list = all(sql, params);
    
    return success(res, list);
  } catch (err) {
    next(err);
  }
}

export function getDeviceHealthStatus(req: Request, res: Response, next: NextFunction) {
  try {
    const { id } = req.params;
    
    const health = getDeviceHealth(id);
    if (!health) {
      throw new AppError('监测点不存在', 404, 404);
    }

    return success(res, health);
  } catch (err) {
    next(err);
  }
}

export function getAllDeviceHealthStatus(req: Request, res: Response, next: NextFunction) {
  try {
    const { type, status } = req.query;
    
    let healthList = getAllDevicesHealth();

    if (type) {
      healthList = healthList.filter(h => h.point_type === type);
    }
    if (status === 'offline') {
      healthList = healthList.filter(h => h.device_status === 'offline');
    } else if (status === 'alert') {
      healthList = healthList.filter(h => h.current_alert !== null);
    } else if (status === 'abnormal') {
      healthList = healthList.filter(h => h.device_status === 'offline' || h.current_alert !== null);
    }

    const stats = {
      total: healthList.length,
      online: healthList.filter(h => h.device_status === 'online').length,
      offline: healthList.filter(h => h.device_status === 'offline').length,
      with_alerts: healthList.filter(h => h.current_alert !== null).length,
      normal: healthList.filter(h => h.device_status === 'online' && !h.current_alert).length,
      avg_health_score: healthList.length > 0 
        ? Math.round(healthList.reduce((sum, h) => sum + h.health_score, 0) / healthList.length)
        : 0
    };

    return success(res, {
      list: healthList,
      statistics: stats
    });
  } catch (err) {
    next(err);
  }
}

export function getDeviceHealthTrendStatus(req: Request, res: Response, next: NextFunction) {
  try {
    const { id } = req.params;
    const { range } = req.query;
    const validRange = range === '7d' ? '7d' : '24h';
    const trend = getDeviceHealthTrend(id, validRange);
    if (!trend) {
      throw new AppError('监测点不存在', 404, 404);
    }
    return success(res, trend);
  } catch (err) {
    next(err);
  }
}

export function getAllDeviceHealthTrendStatus(req: Request, res: Response, next: NextFunction) {
  try {
    const { range, type, sort } = req.query;
    const validRange = range === '7d' ? '7d' : '24h';
    let list = getAllDevicesHealthTrend(validRange);
    if (type) {
      list = list.filter(t => t.point_type === type);
    }
    if (sort === 'online_rate') {
      list = [...list].sort((a, b) => a.online_rate - b.online_rate);
    } else if (sort === 'offline_count') {
      list = [...list].sort((a, b) => b.offline_count - a.offline_count);
    } else if (sort === 'alerts') {
      list = [...list].sort((a, b) => b.total_alerts - a.total_alerts);
    }

    const stats = {
      range: validRange,
      total: list.length,
      avg_online_rate: list.length > 0 ? Math.round(list.reduce((s, t) => s + t.online_rate, 0) / list.length) : 0,
      total_offline_count: list.reduce((s, t) => s + t.offline_count, 0),
      total_recovery_count: list.reduce((s, t) => s + t.recovery_count, 0),
      total_alerts: list.reduce((s, t) => s + t.total_alerts, 0)
    };

    return success(res, { list, statistics: stats });
  } catch (err) {
    next(err);
  }
}

export function getDeviceHealthPredictionStatus(req: Request, res: Response, next: NextFunction) {
  try {
    const { id } = req.params;
    const prediction = getDeviceHealthPrediction(id);
    if (!prediction) throw new AppError('监测点不存在', 404, 404);
    return success(res, prediction);
  } catch (err) {
    next(err);
  }
}

export function getHighRiskDevicesList(req: Request, res: Response, next: NextFunction) {
  try {
    const { risk_level, type } = req.query;
    let list = getHighRiskDevices(risk_level as string);
    if (type) list = list.filter((p: any) => p.point_type === type);

    const stats = {
      total: list.length,
      critical: list.filter((p: any) => p.risk_level === 'critical').length,
      high: list.filter((p: any) => p.risk_level === 'high').length,
      medium: list.filter((p: any) => p.risk_level === 'medium').length,
      low: list.filter((p: any) => p.risk_level === 'low').length
    };

    return success(res, { list, statistics: stats });
  } catch (err) {
    next(err);
  }
}
