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

    const highWaterPoints = all<any>(`
      SELECT mp.id, mp.name, mp.code, mp.type, mp.warning_water_level, 
             mp.critical_water_level, wlr.water_level, wlr.report_time,
             CASE 
               WHEN wlr.water_level >= mp.critical_water_level THEN 'critical'
               WHEN wlr.water_level >= mp.warning_water_level THEN 'warning'
               ELSE 'normal'
             END as level
      FROM monitoring_points mp
      JOIN (
        SELECT point_id, water_level, report_time,
               ROW_NUMBER() OVER (PARTITION BY point_id ORDER BY report_time DESC) as rn
        FROM water_level_records
      ) wlr ON mp.id = wlr.point_id AND wlr.rn = 1
      WHERE mp.status = 'active' AND wlr.water_level >= mp.warning_water_level
      ORDER BY wlr.water_level DESC
    `);

    const heavyRainPoints = all<any>(`
      SELECT mp.id, mp.name, mp.code, mp.type, mp.warning_rainfall,
             rr.rainfall_1h, rr.rainfall_24h, rr.report_time,
             CASE
               WHEN rr.rainfall_1h >= mp.warning_rainfall * 2 THEN 'critical'
               WHEN rr.rainfall_1h >= mp.warning_rainfall THEN 'warning'
               ELSE 'normal'
             END as level
      FROM monitoring_points mp
      JOIN (
        SELECT point_id, rainfall_1h, rainfall_24h, report_time,
               ROW_NUMBER() OVER (PARTITION BY point_id ORDER BY report_time DESC) as rn
        FROM rainfall_records
      ) rr ON mp.id = rr.point_id AND rr.rn = 1
      WHERE mp.status = 'active' AND rr.rainfall_1h >= mp.warning_rainfall
      ORDER BY rr.rainfall_1h DESC
    `);

    const offlinePoints = all<any>(`
      SELECT id, name, code, type, last_report_time, district, responsibility_area, person_in_charge, contact_phone,
             ROUND((JULIANDAY('now', 'localtime') - JULIANDAY(last_report_time)) * 1440) as offline_minutes
      FROM monitoring_points
      WHERE status = 'active' AND device_status = 'offline'
      ORDER BY last_report_time ASC
    `);

    const pendingAlerts = all<any>(`
      SELECT a.id, a.point_id, a.alert_type, a.alert_level, a.title, a.content,
             a.value, a.threshold, a.status, a.report_time, a.created_at,
             a.confirmed_by, a.assigned_to,
             mp.name as point_name, mp.code as point_code, mp.type as point_type,
             mp.district, mp.responsibility_area, mp.person_in_charge, mp.contact_phone
      FROM alerts a
      JOIN monitoring_points mp ON a.point_id = mp.id
      WHERE a.status IN ('pending', 'confirmed', 'assigned')
      ORDER BY 
        CASE a.alert_level WHEN 'critical' THEN 1 WHEN 'warning' THEN 2 ELSE 3 END,
        a.created_at DESC
    `);

    const allActivePoints = all<any>(`
      SELECT id, name, code, type, device_status, last_report_time,
             district, responsibility_area, person_in_charge, contact_phone
      FROM monitoring_points WHERE status = 'active'
    `);

    const typeLabels: Record<string, string> = {
      river: '河道',
      reservoir: '水库',
      pumping_station: '泵站'
    };

    function buildGroup(key: string | null, keyName: string, points: any[]) {
      const pointIds = points.map(p => p.id);
      const groupHighWater = highWaterPoints.filter((p: any) => pointIds.includes(p.id));
      const groupHeavyRain = heavyRainPoints.filter((p: any) => pointIds.includes(p.id));
      const groupOffline = offlinePoints.filter((p: any) => pointIds.includes(p.id));
      const groupPending = pendingAlerts.filter((a: any) => pointIds.includes(a.point_id));
      return {
        group_key: key,
        group_name: keyName,
        point_count: points.length,
        online_count: points.filter((p: any) => p.device_status === 'online').length,
        offline_count: points.filter((p: any) => p.device_status === 'offline').length,
        points: points.map(p => ({
          id: p.id, name: p.name, code: p.code, type: p.type,
          type_name: typeLabels[p.type] || p.type,
          device_status: p.device_status,
          last_report_time: p.last_report_time,
          person_in_charge: p.person_in_charge,
          contact_phone: p.contact_phone,
          has_high_water: groupHighWater.some((h: any) => h.id === p.id),
          has_heavy_rain: groupHeavyRain.some((h: any) => h.id === p.id),
          pending_alerts: groupPending.filter((a: any) => a.point_id === p.id)
        })),
        high_water: groupHighWater,
        heavy_rain: groupHeavyRain,
        offline: groupOffline,
        pending_alerts: groupPending,
        summary: {
          high_water_count: groupHighWater.length,
          heavy_rain_count: groupHeavyRain.length,
          offline_count: groupOffline.length,
          pending_alert_count: groupPending.length,
          critical_count: groupPending.filter((a: any) => a.alert_level === 'critical').length
        }
      };
    }

    const groupedByType = ['river', 'reservoir', 'pumping_station'].map(type => {
      const points = allActivePoints.filter((p: any) => p.type === type);
      return buildGroup(type, typeLabels[type] || type, points);
    });

    const districtMap = new Map<string, any[]>();
    const areaMap = new Map<string, any[]>();
    allActivePoints.forEach((p: any) => {
      const d = p.district || '未设置行政区';
      if (!districtMap.has(d)) districtMap.set(d, []);
      districtMap.get(d)!.push(p);
      const a = p.responsibility_area || '未设置责任片区';
      if (!areaMap.has(a)) areaMap.set(a, []);
      areaMap.get(a)!.push(p);
    });

    const groupedByDistrict = Array.from(districtMap.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([k, v]) => buildGroup(k, k, v));

    const groupedByArea = Array.from(areaMap.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([k, v]) => buildGroup(k, k, v));

    const overallSummary = {
      high_water_count: highWaterPoints.length,
      heavy_rain_count: heavyRainPoints.length,
      offline_count: offlinePoints.length,
      pending_alert_count: pendingAlerts.length,
      critical_count: pendingAlerts.filter((a: any) => a.alert_level === 'critical').length,
      has_urgent: highWaterPoints.some((p: any) => p.level === 'critical') ||
                  heavyRainPoints.some((p: any) => p.level === 'critical') ||
                  pendingAlerts.some((a: any) => a.alert_level === 'critical')
    };

    const recentAlerts = all<any>(`
      SELECT a.*, mp.name as point_name, mp.code as point_code, mp.type as point_type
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

    return success(res, {
      date: targetDate,
      duty_list: dutyList,
      point_stats: pointStats,
      alert_stats: alertStats,
      overall_summary: overallSummary,
      grouped_by_type: groupedByType,
      grouped_by_district: groupedByDistrict,
      grouped_by_area: groupedByArea,
      high_water_points: highWaterPoints,
      heavy_rain_points: heavyRainPoints,
      offline_points: offlinePoints,
      pending_alerts: pendingAlerts,
      recent_alerts: recentAlerts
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

    const alertTypeLabels: Record<string, string> = {
      water_level: '水位超限',
      rainfall: '雨量突增',
      device_offline: '设备离线'
    };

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
        let smsContent = '';
        if (alert.alert_type === 'device_offline') {
          smsContent = `【设备告警】${alert.point_name}监测设备已离线超过30分钟，最后上报时间：${alert.report_time}。请尽快安排运维人员检查设备连接状态，确保监测数据正常传输。`;
        } else {
          smsContent = `【水利预警】${alert.title}。${alert.content}请及时处理。`;
        }
        smsList.push({
          alert_id: alert.id,
          alert_type: alert.alert_type,
          alert_type_label: alertTypeLabels[alert.alert_type] || alert.alert_type,
          sms_content: smsContent,
          phone_numbers: []
        });
      }
      return success(res, smsList);
    }

    const alert = get<any>(`
      SELECT a.*, mp.name as point_name, mp.code as point_code, mp.location
      FROM alerts a
      JOIN monitoring_points mp ON a.point_id = mp.id
      WHERE a.id = ?
    `, [alert_id]);

    if (!alert) {
      throw new AppError('告警不存在', 404, 404);
    }

    let smsContent = '';
    let suggestion = '';

    if (alert.alert_type === 'device_offline') {
      if (template_type === 'alert') {
        smsContent = `【设备告警】${alert.point_name}监测设备已离线，请立即处理。设备位置：${alert.location || '未设置'}，最后上报时间：${alert.report_time}，离线时长已超过30分钟。请安排运维人员前往检查设备供电、网络连接及传感器状态。`;
        suggestion = '建议发送给运维组长、设备管理员及现场值班人员';
      } else if (template_type === 'duty') {
        smsContent = `【防汛值班】${alert.point_name}监测设备离线告警，最后上报：${alert.report_time}。请值班人员关注并协调处理。`;
        suggestion = '建议发送给当日值班领导和值班人员';
      } else if (template_type === 'summary') {
        smsContent = `【设备简报】${alert.point_name}(${alert.point_code})监测设备离线，已超过30分钟未上报数据，请及时处理恢复。`;
        suggestion = '建议发送给运维团队负责人';
      } else if (template_type === 'recovery') {
        smsContent = `【设备恢复】${alert.point_name}监测设备已恢复正常上报，设备离线告警已自动解除。`;
        suggestion = '建议发送给之前收到告警通知的相关人员';
      }
    } else if (alert.alert_type === 'water_level') {
      if (template_type === 'alert') {
        smsContent = `【水位预警】${alert.title}。当前水位${alert.value}米，${alert.alert_level === 'critical' ? '已超保证水位' : '已超警戒水位'}${alert.threshold}米。${alert.location ? '位置：' + alert.location + '。' : ''}请立即组织巡查，做好防汛应急准备。`;
        suggestion = '建议发送给值班领导、现场负责人及防汛应急队伍';
      } else if (template_type === 'duty') {
        smsContent = `【防汛值班】提醒：${alert.point_name}发生水位超限告警，当前${alert.value}米，请值班人员密切关注水情变化。`;
        suggestion = '建议发送给当日值班人员';
      } else if (template_type === 'summary') {
        smsContent = `【水情简报】${alert.point_name}水位${alert.value}米，超${alert.alert_level === 'critical' ? '保证' : '警戒'}水位，请注意防范。`;
        suggestion = '建议发送给相关领导参考';
      }
    } else if (alert.alert_type === 'rainfall') {
      if (template_type === 'alert') {
        smsContent = `【雨量预警】${alert.title}。${alert.point_name}1小时降雨量${alert.value}毫米，已超过阈值${alert.threshold}毫米。${alert.location ? '位置：' + alert.location + '。' : ''}请警惕山洪、滑坡等次生灾害，加强巡查预警。`;
        suggestion = '建议发送给值班领导、地质灾害防控人员及下游受影响区域负责人';
      } else if (template_type === 'duty') {
        smsContent = `【防汛值班】${alert.point_name}出现强降雨，1小时雨量${alert.value}毫米，请值班人员关注雨情并做好预警准备。`;
        suggestion = '建议发送给当日值班人员';
      } else if (template_type === 'summary') {
        smsContent = `【雨情简报】${alert.point_name}1小时降雨${alert.value}毫米，超警戒阈值，请加强巡查防范。`;
        suggestion = '建议发送给相关领导参考';
      }
    }

    return success(res, {
      alert_id,
      alert_type: alert.alert_type,
      alert_type_label: alertTypeLabels[alert.alert_type] || alert.alert_type,
      template_type,
      sms_content: smsContent,
      suggestion
    });
  } catch (err) {
    next(err);
  }
}

export function generateGroupBriefing(req: Request, res: Response, next: NextFunction) {
  try {
    const { category, shift, include_handover } = req.body;
    const categories = category ? (Array.isArray(category) ? category : [category]) : ['critical_alert', 'long_offline', 'alert_overdue'];

    const alertTypeLabels: Record<string, string> = {
      water_level: '水位超限',
      rainfall: '雨量突增',
      device_offline: '设备离线'
    };
    const alertLevelLabels: Record<string, string> = {
      critical: '🔴 紧急',
      warning: '🟠 警告',
      info: '🟡 提示'
    };

    const now = dayjs();
    let shiftLabel = '';
    let shiftStart: dayjs.Dayjs | null = null;
    let shiftEnd: dayjs.Dayjs | null = null;
    let prevShiftStart: dayjs.Dayjs | null = null;
    let prevShiftEnd: dayjs.Dayjs | null = null;

    if (shift === 'morning') {
      shiftLabel = '早班';
      shiftStart = now.hour(8).minute(0).second(0);
      shiftEnd = now.hour(20).minute(0).second(0);
      prevShiftStart = now.subtract(1, 'day').hour(20).minute(0).second(0);
      prevShiftEnd = now.hour(8).minute(0).second(0);
    } else if (shift === 'night') {
      shiftLabel = '晚班';
      shiftStart = now.hour(20).minute(0).second(0);
      shiftEnd = now.add(1, 'day').hour(8).minute(0).second(0);
      prevShiftStart = now.hour(8).minute(0).second(0);
      prevShiftEnd = now.hour(20).minute(0).second(0);
    }

    const items: any[] = [];

    if (categories.includes('critical_alert')) {
      const criticalAlerts = all<any>(`
        SELECT a.id, a.point_id, a.alert_type, a.alert_level, a.title, a.content, a.value, a.threshold,
               a.status, a.report_time, a.created_at, a.confirmed_by, a.assigned_to,
               mp.name as point_name, mp.code as point_code, mp.district, mp.responsibility_area,
               mp.person_in_charge, mp.contact_phone
        FROM alerts a
        JOIN monitoring_points mp ON a.point_id = mp.id
        WHERE a.alert_level = 'critical' AND a.status IN ('pending', 'confirmed', 'assigned')
        ORDER BY a.created_at DESC
      `);
      criticalAlerts.forEach((a: any) => {
        const suggestion = a.alert_type === 'water_level'
          ? '立即组织现场巡查，加密监测频率，做好防汛应急队伍和物资待命准备'
          : a.alert_type === 'rainfall'
          ? '加强雨情监测，警惕山洪滑坡等次生灾害，通知下游受影响区域做好防范'
          : '立即通知运维人员赴现场检查供电、网络和传感器状态';
        items.push({
          category: 'critical_alert',
          category_label: '紧急告警',
          emoji: '🚨',
          title: `【紧急告警】${a.point_name} - ${alertTypeLabels[a.alert_type]}`,
          point_name: a.point_name,
          point_code: a.point_code,
          district: a.district,
          responsibility_area: a.responsibility_area,
          person_in_charge: a.person_in_charge || a.assigned_to || a.confirmed_by || '待指派负责人',
          contact_phone: a.contact_phone,
          risk: `${alertLevelLabels[a.alert_level]} ${a.title}。当前值 ${a.value}，阈值 ${a.threshold}`,
          created_at: a.created_at,
          suggested_action: suggestion
        });
      });
    }

    if (categories.includes('long_offline')) {
      const longOfflinePoints = all<any>(`
        SELECT id, name, code, type, district, responsibility_area, person_in_charge, contact_phone,
               last_report_time,
               ROUND((JULIANDAY('now', 'localtime') - JULIANDAY(last_report_time)) * 1440) as offline_minutes
        FROM monitoring_points
        WHERE status = 'active' AND device_status = 'offline'
          AND ROUND((JULIANDAY('now', 'localtime') - JULIANDAY(last_report_time)) * 1440) >= 60
        ORDER BY offline_minutes DESC
      `);
      longOfflinePoints.forEach((p: any) => {
        items.push({
          category: 'long_offline',
          category_label: '设备长时间离线',
          emoji: '📴',
          title: `【设备离线】${p.name} 已离线超过 ${p.offline_minutes} 分钟`,
          point_name: p.name,
          point_code: p.code,
          district: p.district,
          responsibility_area: p.responsibility_area,
          person_in_charge: p.person_in_charge || '待指派负责人',
          contact_phone: p.contact_phone,
          risk: `最后上报时间：${p.last_report_time}，累计离线 ${p.offline_minutes} 分钟，可能影响水情监测连续性`,
          last_report_time: p.last_report_time,
          offline_minutes: p.offline_minutes,
          suggested_action: '请立即联系运维人员赴现场排查供电、网络连接及传感器工作状态，必要时启用备用采集设备'
        });
      });
    }

    if (categories.includes('alert_overdue')) {
      const nowStr = now.format('YYYY-MM-DD HH:mm:ss');
      const overdueAlerts = all<any>(`
        SELECT a.id, a.point_id, a.alert_type, a.alert_level, a.title, a.content, a.status,
               a.report_time, a.created_at, a.confirmed_by, a.assigned_to,
               mp.name as point_name, mp.code as point_code, mp.district, mp.responsibility_area,
               mp.person_in_charge, mp.contact_phone,
               ROUND((JULIANDAY(?) - JULIANDAY(a.created_at)) * 1440) as pending_minutes
        FROM alerts a
        JOIN monitoring_points mp ON a.point_id = mp.id
        WHERE a.status IN ('pending', 'confirmed', 'assigned')
          AND ROUND((JULIANDAY(?) - JULIANDAY(a.created_at)) * 1440) >= 120
        ORDER BY pending_minutes DESC
      `, [nowStr, nowStr]);
      overdueAlerts.forEach((a: any) => {
        items.push({
          category: 'alert_overdue',
          category_label: '告警超时未闭环',
          emoji: '⏰',
          title: `【超时未闭环】${a.point_name} - ${alertTypeLabels[a.alert_type]} 已待处理 ${a.pending_minutes} 分钟`,
          point_name: a.point_name,
          point_code: a.point_code,
          district: a.district,
          responsibility_area: a.responsibility_area,
          person_in_charge: a.assigned_to || a.confirmed_by || a.person_in_charge || '待指派负责人',
          contact_phone: a.contact_phone,
          risk: `${alertLevelLabels[a.alert_level]} ${a.title}，告警产生于 ${a.created_at}，已待处理 ${a.pending_minutes} 分钟仍未闭环`,
          created_at: a.created_at,
          pending_minutes: a.pending_minutes,
          suggested_action: '请立即督办相关负责人，明确处理时限；必要时升级上报值班领导，同步生成运维工单跟踪处置'
        });
      });
    }

    let handover: any = null;
    if (include_handover && shift && prevShiftStart && prevShiftEnd) {
      const prevStartStr = prevShiftStart.format('YYYY-MM-DD HH:mm:ss');
      const prevEndStr = prevShiftEnd.format('YYYY-MM-DD HH:mm:ss');

      const handedAlerts = all<any>(`
        SELECT a.id, a.point_id, a.alert_type, a.alert_level, a.title, a.status, a.created_at,
               a.confirmed_by, a.assigned_to,
               mp.name as point_name, mp.district, mp.responsibility_area, mp.person_in_charge
        FROM alerts a
        JOIN monitoring_points mp ON a.point_id = mp.id
        WHERE a.created_at >= ? AND a.created_at <= ?
          AND a.status IN ('pending', 'confirmed', 'assigned')
        ORDER BY CASE a.alert_level WHEN 'critical' THEN 1 WHEN 'warning' THEN 2 ELSE 3 END, a.created_at DESC
      `, [prevStartStr, prevEndStr]);

      const handedOffline = all<any>(`
        SELECT id, name, code, type, district, responsibility_area, person_in_charge,
               last_report_time,
               ROUND((JULIANDAY(?) - JULIANDAY(last_report_time)) * 1440) as offline_minutes
        FROM monitoring_points
        WHERE status = 'active' AND device_status = 'offline'
          AND last_report_time <= ?
        ORDER BY offline_minutes DESC
      `, [now.format('YYYY-MM-DD HH:mm:ss'), prevEndStr]);

      const handedWorkOrders = all<any>(`
        SELECT wo.id, wo.title, wo.priority, wo.status, wo.assignee, wo.expected_finish_at, wo.created_at,
               mp.name as point_name, mp.district, mp.responsibility_area
        FROM work_orders wo
        JOIN monitoring_points mp ON wo.point_id = mp.id
        WHERE wo.created_at <= ?
          AND wo.status NOT IN ('accepted', 'closed')
        ORDER BY
          CASE wo.priority WHEN 'urgent' THEN 1 WHEN 'high' THEN 2 WHEN 'medium' THEN 3 ELSE 4 END,
          wo.created_at DESC
      `, [prevEndStr]);

      handover = {
        from_shift: shift === 'morning' ? '晚班' : '早班',
        to_shift: shiftLabel,
        shift_period: `${prevStartStr} ~ ${prevEndStr}`,
        pending_alerts: handedAlerts,
        offline_devices: handedOffline,
        open_work_orders: handedWorkOrders,
        summary: {
          pending_alerts_count: handedAlerts.length,
          offline_devices_count: handedOffline.length,
          open_work_orders_count: handedWorkOrders.length,
          critical_alerts_count: handedAlerts.filter((a: any) => a.alert_level === 'critical').length
        }
      };
    }

    const briefingParts: string[] = [];
    briefingParts.push(`═════════════════════════════`);
    if (shift) {
      briefingParts.push(`📢 智慧水利${shiftLabel}值班简报`);
    } else {
      briefingParts.push(`📢 智慧水利值班群简报`);
    }
    briefingParts.push(`生成时间：${now.format('YYYY-MM-DD HH:mm:ss')}`);
    if (shift && shiftStart && shiftEnd) {
      briefingParts.push(`本班时段：${shiftStart.format('YYYY-MM-DD HH:mm')} ~ ${shiftEnd.format('YYYY-MM-DD HH:mm')}`);
    }
    briefingParts.push(`═════════════════════════════`);
    briefingParts.push(``);

    if (handover) {
      briefingParts.push(`📋 【交接班 - ${handover.from_shift}移交】`);
      briefingParts.push(`交接班时段：${handover.shift_period}`);
      if (handover.summary.pending_alerts_count > 0) {
        briefingParts.push(`  ⚠️ 上一班遗留未闭环告警 ${handover.summary.pending_alerts_count} 条（其中紧急 ${handover.summary.critical_alerts_count} 条）`);
        handover.pending_alerts.slice(0, 5).forEach((a: any, i: number) => {
          briefingParts.push(`     ${i + 1}. [${a.alert_level === 'critical' ? '🔴' : '🟠'}] ${a.point_name} - ${a.title}`);
          briefingParts.push(`        状态：${a.status}  负责人：${a.assigned_to || a.confirmed_by || '待指派'}`);
        });
        if (handover.pending_alerts.length > 5) {
          briefingParts.push(`     ... 还有 ${handover.pending_alerts.length - 5} 条请查阅告警中心`);
        }
      } else {
        briefingParts.push(`  ✅ 上一班无遗留未闭环告警`);
      }
      if (handover.summary.offline_devices_count > 0) {
        briefingParts.push(`  📴 上一班遗留离线设备 ${handover.summary.offline_devices_count} 台`);
      }
      if (handover.summary.open_work_orders_count > 0) {
        briefingParts.push(`  📝 上一班未完成工单 ${handover.summary.open_work_orders_count} 条`);
      }
      briefingParts.push(`  👉 请本班值班人员跟进上述事项，确保闭环`);
      briefingParts.push(``);
    }

    if (items.length === 0) {
      briefingParts.push(`✅ 当前无紧急告警、无长时间离线设备、无超时未闭环告警，系统运行平稳。`);
    } else {
      briefingParts.push(`📊 重点关注事项（共 ${items.length} 项）：`);
      briefingParts.push(``);
      items.forEach((it, idx) => {
        briefingParts.push(`${idx + 1}. ${it.emoji} ${it.title}`);
        briefingParts.push(`   📍 站点：${it.point_name}${it.point_code ? '(' + it.point_code + ')' : ''}`);
        if (it.district) briefingParts.push(`   🏛 行政区：${it.district}`);
        if (it.responsibility_area) briefingParts.push(`   🎯 责任片区：${it.responsibility_area}`);
        briefingParts.push(`   👤 负责人：${it.person_in_charge}${it.contact_phone ? ' / ' + it.contact_phone : ''}`);
        briefingParts.push(`   ⚠️ 当前风险：${it.risk}`);
        briefingParts.push(`   💡 建议动作：${it.suggested_action}`);
        briefingParts.push(``);
      });
      briefingParts.push(`请相关负责人尽快响应并反馈处置进展，值班人员跟踪闭环。`);
    }

    if (shift === 'morning') {
      briefingParts.push(``);
      briefingParts.push(`🌅 早班重点提示：`);
      briefingParts.push(`  • 完成早间水情巡检，核对各站点数据上报情况`);
      briefingParts.push(`  • 关注降雨趋势和水位变化，做好当日防汛研判`);
      briefingParts.push(`  • 跟进夜班遗留事项，按优先级安排处置`);
      briefingParts.push(`  • 上午 10:00 前完成值班日志初报`);
    } else if (shift === 'night') {
      briefingParts.push(``);
      briefingParts.push(`🌙 晚班重点提示：`);
      briefingParts.push(`  • 加强夜间巡查频次，重点关注高风险站点`);
      briefingParts.push(`  • 夜间降雨易引发山洪，保持与气象部门联动`);
      briefingParts.push(`  • 保持通讯畅通，遇紧急情况立即上报值班领导`);
      briefingParts.push(`  • 次日 07:30 前整理夜班情况，准备早班交接`);
    }

    briefingParts.push(``);
    briefingParts.push(`═════════════════════════════`);
    const briefingText = briefingParts.join('\n');

    return success(res, {
      generated_at: now.format('YYYY-MM-DD HH:mm:ss'),
      shift: shift || null,
      shift_label: shiftLabel || null,
      categories,
      total_items: items.length,
      items,
      handover,
      briefing_text: briefingText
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
    let totalRainfall = 0;
    const overWarningPoints: any[] = [];
    const overCriticalPoints: any[] = [];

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

      if (rainStats.total_rainfall) {
        totalRainfall += rainStats.total_rainfall;
      }

      if (waterStats.max_level >= point.critical_water_level) {
        overCriticalPoints.push({
          name: point.name,
          max_level: waterStats.max_level,
          threshold: point.critical_water_level,
          type: point.type
        });
      } else if (waterStats.max_level >= point.warning_water_level) {
        overWarningPoints.push({
          name: point.name,
          max_level: waterStats.max_level,
          threshold: point.warning_water_level,
          type: point.type
        });
      }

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
        SUM(CASE WHEN alert_type = 'device_offline' THEN 1 ELSE 0 END) as device_alerts,
        SUM(CASE WHEN status = 'closed' THEN 1 ELSE 0 END) as closed_alerts,
        SUM(CASE WHEN status IN ('pending', 'confirmed', 'assigned') THEN 1 ELSE 0 END) as open_alerts
      FROM alerts
      WHERE report_time BETWEEN ? AND ?
    `, [startOfDay, endOfDay]) || {};

    const inspectionCount = get<any>(`
      SELECT COUNT(*) as cnt FROM inspection_records
      WHERE inspection_time BETWEEN ? AND ?
    `, [startOfDay, endOfDay]) || {};

    const offlinePoints = all<any>(`
      SELECT name, type, last_report_time
      FROM monitoring_points
      WHERE status = 'active' AND device_status = 'offline'
    `);

    const typeLabels: Record<string, string> = {
      river: '河道',
      reservoir: '水库',
      pumping_station: '泵站'
    };

    const summaryParts: string[] = [];

    summaryParts.push(`【${targetDate} 水情日报摘要】`);

    const overWarningCount = overWarningPoints.length + overCriticalPoints.length;
    if (overWarningCount > 0) {
      const criticalNames = overCriticalPoints.map(p => `${p.name}(${typeLabels[p.type]})`).join('、');
      const warningNames = overWarningPoints.map(p => `${p.name}(${typeLabels[p.type]})`).join('、');
      let waterText = `超警站点共${overWarningCount}个`;
      if (overCriticalPoints.length > 0) {
        waterText += `，其中超保证水位${overCriticalPoints.length}个(${criticalNames})`;
      }
      if (overWarningPoints.length > 0) {
        waterText += `，超警戒水位${overWarningPoints.length}个(${warningNames})`;
      }
      summaryParts.push(waterText);
    } else {
      summaryParts.push(`今日所有监测点水位均在警戒线以下，水情平稳`);
    }

    summaryParts.push(`累计降雨${totalRainfall.toFixed(1)}毫米`);

    if (alertStats.total > 0) {
      let alertText = `今日共产生告警${alertStats.total}条`;
      if (alertStats.critical_count > 0) alertText += `，其中紧急告警${alertStats.critical_count}条`;
      if (alertStats.warning_count > 0) alertText += `，预警${alertStats.warning_count}条`;
      if (alertStats.device_alerts > 0) alertText += `，设备离线告警${alertStats.device_alerts}条`;
      alertText += `；已处理${alertStats.closed_alerts || 0}条，待闭环${alertStats.open_alerts || 0}条`;
      summaryParts.push(alertText);
    } else {
      summaryParts.push(`今日无告警产生`);
    }

    if (offlinePoints.length > 0) {
      const offlineNames = offlinePoints.map(p => `${p.name}(${typeLabels[p.type]})`).join('、');
      summaryParts.push(`离线设备${offlinePoints.length}个：${offlineNames}，请尽快安排检查维护`);
    }

    summaryParts.push(`今日完成人工巡查${inspectionCount.cnt || 0}次`);

    const pendingAlerts = alertStats.open_alerts || 0;
    if (pendingAlerts > 0 || offlinePoints.length > 0) {
      summaryParts.push(`⚠️ 未闭环事项：待处理告警${pendingAlerts}条，离线设备${offlinePoints.length}个，请值班人员跟进处理`);
    } else {
      summaryParts.push(`✅ 今日所有事项均已闭环，运行正常`);
    }

    const summary = summaryParts.join('。');

    const pendingAlertsDetail = all<any>(`
      SELECT a.id, a.title, a.alert_type, a.alert_level, a.status,
             a.report_time, a.created_at,
             mp.name as point_name, mp.code as point_code, mp.type as point_type,
             a.confirmed_by, a.assigned_to
      FROM alerts a
      JOIN monitoring_points mp ON a.point_id = mp.id
      WHERE a.status IN ('pending', 'confirmed', 'assigned')
      ORDER BY 
        CASE a.alert_level WHEN 'critical' THEN 1 WHEN 'warning' THEN 2 ELSE 3 END,
        a.created_at DESC
    `);

    const alertTypeLabels: Record<string, string> = {
      water_level: '水位超限',
      rainfall: '雨量突增',
      device_offline: '设备离线'
    };

    const alertLevelLabels: Record<string, string> = {
      critical: '紧急',
      warning: '预警'
    };

    const statusLabels: Record<string, string> = {
      pending: '待确认',
      confirmed: '已确认',
      assigned: '已转派'
    };

    const overdueWorkOrders = all<any>(`
      SELECT wo.id, wo.title, wo.status, wo.priority, wo.work_order_type,
             wo.assignee, wo.creator, wo.expected_finish_at, wo.created_at,
             mp.name as point_name, mp.code as point_code, mp.type as point_type,
             mp.district, mp.responsibility_area, mp.person_in_charge,
             (CAST(strftime('%s','now','localtime') AS INTEGER) - CAST(strftime('%s', wo.expected_finish_at) AS INTEGER)) / 60 as overdue_minutes
      FROM work_orders wo
      JOIN monitoring_points mp ON wo.point_id = mp.id
      WHERE wo.expected_finish_at IS NOT NULL
        AND wo.status NOT IN ('accepted', 'closed')
        AND wo.expected_finish_at < datetime('now', 'localtime')
      ORDER BY wo.expected_finish_at ASC
    `);

    const workOrderStatusLabels: Record<string, string> = {
      created: '已创建',
      assigned: '已派工',
      in_progress: '处理中',
      resolved: '待验收',
      accepted: '已验收',
      closed: '已关闭'
    };

    const workOrderPriorityLabels: Record<string, string> = {
      low: '低',
      normal: '普通',
      high: '高',
      urgent: '紧急'
    };

    const groupedRiskByType: Record<string, any> = {};
    ['river', 'reservoir', 'pumping_station'].forEach(type => {
      groupedRiskByType[type] = {
        type_name: typeLabels[type],
        over_warning: [...overWarningPoints, ...overCriticalPoints].filter(p => p.type === type),
        offline: offlinePoints.filter(p => p.type === type),
        pending_alerts: pendingAlertsDetail.filter(a => a.point_type === type),
        overdue_work_orders: overdueWorkOrders.filter(w => w.point_type === type),
        rainfall_points: pointReports.filter(p => p.type === type && p.rainfall && p.rainfall.total_rainfall > 0)
      };
    });

    const reportTextParts: string[] = [];
    reportTextParts.push(`┏━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┓`);
    reportTextParts.push(`┃      ${targetDate} 智慧水利日报汇报         ┃`);
    reportTextParts.push(`┗━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┛`);
    reportTextParts.push('');
    reportTextParts.push(`【总体情况】`);
    reportTextParts.push(`  • 在线监测点：${(points as any[]).length - offlinePoints.length}/${(points as any[]).length} 个`);
    reportTextParts.push(`  • 超警站点：${overWarningPoints.length + overCriticalPoints.length} 个（紧急${overCriticalPoints.length}个，预警${overWarningPoints.length}个）`);
    reportTextParts.push(`  • 累计降雨：${totalRainfall.toFixed(1)} 毫米`);
    reportTextParts.push(`  • 今日告警：${alertStats.total || 0} 条，已处理${alertStats.closed_alerts || 0}条，待闭环${pendingAlerts}条`);
    reportTextParts.push(`  • 超时工单：${overdueWorkOrders.length} 条`);
    reportTextParts.push(`  • 人工巡查：${inspectionCount.cnt || 0} 次`);
    reportTextParts.push('');

    ['river', 'reservoir', 'pumping_station'].forEach(type => {
      const group = groupedRiskByType[type];
      reportTextParts.push(`【${group.type_name}站点风险分析】`);
      
      if (group.over_warning.length === 0 && group.offline.length === 0 && group.pending_alerts.length === 0 && group.overdue_work_orders.length === 0) {
        reportTextParts.push(`  • 运行状态：✅ 全部正常，无风险点`);
      } else {
        if (group.over_warning.length > 0) {
          reportTextParts.push(`  • 🔴 超警站点（${group.over_warning.length}个）：`);
          group.over_warning.forEach((p: any) => {
            const isCritical = overCriticalPoints.some(c => c.name === p.name);
            reportTextParts.push(`    - ${p.name}：当前最高${p.max_level}米（${isCritical ? '超保证水位' : '超警戒水位'}${p.threshold}米）`);
          });
        }
        if (group.offline.length > 0) {
          reportTextParts.push(`  • ⚠️ 离线设备（${group.offline.length}个）：`);
          group.offline.forEach((p: any) => {
            reportTextParts.push(`    - ${p.name}：最后上报 ${p.last_report_time}`);
          });
        }
        if (group.pending_alerts.length > 0) {
          reportTextParts.push(`  • ⏳ 待处理告警（${group.pending_alerts.length}条）：`);
          group.pending_alerts.forEach((a: any) => {
            const owner = a.assigned_to || a.confirmed_by || '未分配';
            reportTextParts.push(`    - [${alertLevelLabels[a.alert_level]}] ${a.point_name} - ${a.title}`);
            reportTextParts.push(`      状态：${statusLabels[a.status]}，负责人：${owner}`);
          });
        }
        if (group.overdue_work_orders.length > 0) {
          reportTextParts.push(`  • 🚨 超时工单（${group.overdue_work_orders.length}条）：`);
          group.overdue_work_orders.forEach((w: any) => {
            reportTextParts.push(`    - [${workOrderPriorityLabels[w.priority] || w.priority}] ${w.point_name} - ${w.title}`);
            reportTextParts.push(`      状态：${workOrderStatusLabels[w.status] || w.status}，处理人：${w.assignee || '未分配'}，已超时${Math.max(0, w.overdue_minutes || 0)}分钟`);
          });
        }
      }
      reportTextParts.push('');
    });

    if (pendingAlertsDetail.length > 0) {
      reportTextParts.push(`【未闭环告警清单】`);
      pendingAlertsDetail.forEach((a: any, i: number) => {
        const owner = a.assigned_to || a.confirmed_by || '待分配负责人';
        reportTextParts.push(`  ${i + 1}. [${alertLevelLabels[a.alert_level]}] ${a.point_name}`);
        reportTextParts.push(`     类型：${alertTypeLabels[a.alert_type] || a.alert_type}`);
        reportTextParts.push(`     标题：${a.title}`);
        reportTextParts.push(`     状态：${statusLabels[a.status]}`);
        reportTextParts.push(`     负责人：${owner}`);
        reportTextParts.push(`     创建时间：${a.created_at}`);
        reportTextParts.push('');
      });
    } else {
      reportTextParts.push(`【未闭环告警清单】✅ 今日无待处理告警`);
      reportTextParts.push('');
    }

    if (overdueWorkOrders.length > 0) {
      reportTextParts.push(`【超时未处理工单清单】`);
      overdueWorkOrders.forEach((w: any, i: number) => {
        reportTextParts.push(`  ${i + 1}. [${workOrderPriorityLabels[w.priority] || w.priority}] ${w.point_name}`);
        reportTextParts.push(`     标题：${w.title}`);
        reportTextParts.push(`     状态：${workOrderStatusLabels[w.status] || w.status}`);
        reportTextParts.push(`     处理人：${w.assignee || '未分配'}`);
        reportTextParts.push(`     预计完成：${w.expected_finish_at}`);
        reportTextParts.push(`     已超时：${Math.max(0, w.overdue_minutes || 0)} 分钟`);
        reportTextParts.push('');
      });
    } else {
      reportTextParts.push(`【超时未处理工单清单】✅ 今日无超时工单`);
      reportTextParts.push('');
    }

    reportTextParts.push(`【明日工作建议】`);
    if (overCriticalPoints.length > 0) {
      reportTextParts.push(`  • 重点关注超保证水位站点，持续做好防汛应急准备`);
    }
    if (offlinePoints.length > 0) {
      reportTextParts.push(`  • 优先安排 ${offlinePoints.length} 个离线设备的现场排查和维护`);
    }
    if (pendingAlerts > 0) {
      reportTextParts.push(`  • 跟进 ${pendingAlerts} 条未闭环告警的处置进度，确保及时响应`);
    }
    if (overdueWorkOrders.length > 0) {
      reportTextParts.push(`  • ⚠️ 立即督办 ${overdueWorkOrders.length} 条超时工单，明确责任和整改时限`);
    }
    if (overCriticalPoints.length === 0 && offlinePoints.length === 0 && pendingAlerts === 0 && overdueWorkOrders.length === 0) {
      reportTextParts.push(`  • 各站点运行良好，继续按计划开展日常巡检`);
    }

    const slaDayStart = targetDate + ' 00:00:00';
    const slaDayEnd = targetDate + ' 23:59:59';

    const dayWorkOrders = all<any>(`
      SELECT wo.*, mp.name as point_name, mp.type as point_type, mp.district, mp.responsibility_area
      FROM work_orders wo
      JOIN monitoring_points mp ON wo.point_id = mp.id
      WHERE wo.created_at >= ? AND wo.created_at <= ?
    `, [slaDayStart, slaDayEnd]);

    let slaSummary: any = null;
    let slaRankingByAssignee: any[] = [];

    if (dayWorkOrders.length > 0) {
      const woIds = dayWorkOrders.map((w: any) => w.id);
      let dayOps: any[] = [];
      if (woIds.length > 0) {
        const placeholders = woIds.map(() => '?').join(',');
        dayOps = all<any>(
          `SELECT * FROM work_order_operations WHERE work_order_id IN (${placeholders}) ORDER BY created_at`,
          woIds
        );
      }
      const opsByWo = new Map<string, any[]>();
      dayOps.forEach((op: any) => {
        if (!opsByWo.has(op.work_order_id)) opsByWo.set(op.work_order_id, []);
        opsByWo.get(op.work_order_id)!.push(op);
      });

      const slaList = dayWorkOrders.map((wo: any) => {
        const ops = opsByWo.get(wo.id) || [];
        const assigns = ops.filter((o: any) => o.operation_type === 'assign');
        const starts = ops.filter((o: any) => o.operation_type === 'start');
        const resolves = ops.filter((o: any) => o.operation_type === 'resolve');
        const firstAssign = assigns[0]?.created_at || wo.assigned_at || wo.created_at;
        const firstStart = starts[0]?.created_at;
        const firstResolve = resolves[0]?.created_at;
        const respMin = firstStart && firstAssign
          ? Math.max(0, Math.floor((new Date(firstStart).getTime() - new Date(firstAssign).getTime()) / 60000))
          : null;
        const handleMin = firstResolve && firstStart
          ? Math.max(0, Math.floor((new Date(firstResolve).getTime() - new Date(firstStart).getTime()) / 60000))
          : null;
        const isOverdue = wo.expected_finish_at && firstResolve
          ? new Date(wo.expected_finish_at).getTime() < new Date(firstResolve).getTime()
          : false;
        const isCompleted = ['accepted', 'closed'].includes(wo.status);
        return {
          id: wo.id, assignee: wo.assignee, point_id: wo.point_id, point_name: wo.point_name,
          priority: wo.priority, status: wo.status,
          response_minutes: respMin, handle_minutes: handleMin,
          is_overdue: isOverdue, is_completed: isCompleted
        };
      });

      const completedSla = slaList.filter((s: any) => s.is_completed);
      const respVals = completedSla.filter((s: any) => s.response_minutes !== null).map((s: any) => s.response_minutes);
      const handleVals = completedSla.filter((s: any) => s.handle_minutes !== null).map((s: any) => s.handle_minutes);
      const avg = (arr: number[]) => arr.length > 0 ? Math.round(arr.reduce((a, b) => a + b, 0) / arr.length) : 0;

      slaSummary = {
        total: slaList.length,
        completed: completedSla.length,
        completion_rate: slaList.length > 0 ? Math.round((completedSla.length / slaList.length) * 100) : 0,
        overdue_count: slaList.filter((s: any) => s.is_overdue).length,
        overdue_rate: completedSla.length > 0
          ? Math.round((slaList.filter((s: any) => s.is_overdue).length / completedSla.length) * 100) : 0,
        avg_response_minutes: avg(respVals),
        avg_handle_minutes: avg(handleVals)
      };

      const byAssignee = new Map<string, any[]>();
      slaList.forEach((s: any) => {
        const key = s.assignee || '未分配';
        if (!byAssignee.has(key)) byAssignee.set(key, []);
        byAssignee.get(key)!.push(s);
      });
      slaRankingByAssignee = Array.from(byAssignee.entries()).map(([name, items]) => {
        const done = items.filter((s: any) => s.is_completed);
        const rv = done.filter((s: any) => s.response_minutes !== null).map((s: any) => s.response_minutes);
        const hv = done.filter((s: any) => s.handle_minutes !== null).map((s: any) => s.handle_minutes);
        return {
          assignee: name,
          total: items.length,
          completed: done.length,
          completion_rate: items.length > 0 ? Math.round((done.length / items.length) * 100) : 0,
          overdue_count: items.filter((s: any) => s.is_overdue).length,
          avg_response_minutes: avg(rv),
          avg_handle_minutes: avg(hv)
        };
      }).sort((a, b) => b.completed - a.completed || a.avg_response_minutes - b.avg_response_minutes);
    }

    const reportText = reportTextParts.join('\n');

    return success(res, {
      date: targetDate,
      summary: summary,
      summary_parts: summaryParts,
      report_text: reportText,
      report_text_parts: reportTextParts,
      grouped_risks: groupedRiskByType,
      pending_alerts_detail: pendingAlertsDetail,
      overdue_work_orders: overdueWorkOrders,
      work_order_statistics: { total_overdue: overdueWorkOrders.length },
      sla_summary: slaSummary,
      sla_ranking_by_assignee: slaRankingByAssignee,
      point_reports: pointReports,
      alert_statistics: alertStats,
      inspection_count: inspectionCount.cnt || 0,
      over_warning_points: overWarningPoints,
      over_critical_points: overCriticalPoints,
      total_rainfall: Number(totalRainfall.toFixed(1)),
      offline_points: offlinePoints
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
        SUM(CASE WHEN alert_level = 'warning' THEN 1 ELSE 0 END) as warning_count,
        SUM(CASE WHEN alert_type = 'water_level' THEN 1 ELSE 0 END) as water_alerts,
        SUM(CASE WHEN alert_type = 'rainfall' THEN 1 ELSE 0 END) as rain_alerts,
        SUM(CASE WHEN alert_type = 'device_offline' THEN 1 ELSE 0 END) as device_alerts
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
        SUM(CASE WHEN status = 'closed' THEN 1 ELSE 0 END) as closed_alerts,
        SUM(CASE WHEN status IN ('pending', 'confirmed', 'assigned') THEN 1 ELSE 0 END) as open_alerts,
        SUM(CASE WHEN alert_type = 'water_level' THEN 1 ELSE 0 END) as water_level_alerts,
        SUM(CASE WHEN alert_type = 'rainfall' THEN 1 ELSE 0 END) as rainfall_alerts,
        SUM(CASE WHEN alert_type = 'device_offline' THEN 1 ELSE 0 END) as device_alerts
      FROM alerts
      WHERE report_time BETWEEN ? AND ?
    `, [startDate, endDate]) || {};

    const inspectionSummary = get<any>(`
      SELECT COUNT(*) as total_inspections, 
             COUNT(DISTINCT point_id) as inspected_points
      FROM inspection_records
      WHERE inspection_time BETWEEN ? AND ?
    `, [startDate, endDate]) || {};

    const rainSummary = get<any>(`
      SELECT 
        SUM(rainfall) as total_rainfall,
        MAX(rainfall_24h) as max_daily_rainfall,
        AVG(rainfall_24h) as avg_daily_rainfall
      FROM rainfall_records
      WHERE report_time BETWEEN ? AND ?
    `, [startDate, endDate]) || {};

    const waterSummary = all<any>(`
      SELECT mp.id, mp.name, mp.type, mp.warning_water_level, mp.critical_water_level,
             MAX(wlr.water_level) as max_level
      FROM monitoring_points mp
      JOIN water_level_records wlr ON mp.id = wlr.point_id
      WHERE wlr.report_time BETWEEN ? AND ? AND mp.status = 'active'
      GROUP BY mp.id, mp.name, mp.type, mp.warning_water_level, mp.critical_water_level
    `, [startDate, endDate]);

    const typeLabels: Record<string, string> = {
      river: '河道',
      reservoir: '水库',
      pumping_station: '泵站'
    };

    const overWarningPointsMonth: any[] = [];
    const overCriticalPointsMonth: any[] = [];

    for (const ws of waterSummary) {
      if (ws.max_level >= ws.critical_water_level) {
        overCriticalPointsMonth.push({
          name: ws.name,
          type: ws.type,
          max_level: ws.max_level,
          threshold: ws.critical_water_level
        });
      } else if (ws.max_level >= ws.warning_water_level) {
        overWarningPointsMonth.push({
          name: ws.name,
          type: ws.type,
          max_level: ws.max_level,
          threshold: ws.warning_water_level
        });
      }
    }

    const offlinePoints = all<any>(`
      SELECT name, type, last_report_time
      FROM monitoring_points
      WHERE status = 'active' AND device_status = 'offline'
    `);

    const summaryParts: string[] = [];
    const monthName = `${targetYear}年${targetMonth}月`;

    summaryParts.push(`【${monthName} 水情月报摘要】`);

    const overWarningCount = overWarningPointsMonth.length + overCriticalPointsMonth.length;
    if (overWarningCount > 0) {
      const criticalNames = overCriticalPointsMonth.map(p => `${p.name}(${typeLabels[p.type]})`).join('、');
      const warningNames = overWarningPointsMonth.map(p => `${p.name}(${typeLabels[p.type]})`).join('、');
      let waterText = `本月超警站点共${overWarningCount}个`;
      if (overCriticalPointsMonth.length > 0) {
        waterText += `，其中超保证水位${overCriticalPointsMonth.length}个(${criticalNames})`;
      }
      if (overWarningPointsMonth.length > 0) {
        waterText += `，超警戒水位${overWarningPointsMonth.length}个(${warningNames})`;
      }
      summaryParts.push(waterText);
    } else {
      summaryParts.push(`本月所有监测点水位均在警戒线以下，水情总体平稳`);
    }

    if (rainSummary.total_rainfall) {
      summaryParts.push(`本月累计降雨${Number(rainSummary.total_rainfall).toFixed(1)}毫米，最大日降雨${Number(rainSummary.max_daily_rainfall || 0).toFixed(1)}毫米`);
    }

    if (monthSummary.total_alerts > 0) {
      let alertText = `本月共产生告警${monthSummary.total_alerts}条`;
      if (monthSummary.critical_alerts > 0) alertText += `，其中紧急告警${monthSummary.critical_alerts}条`;
      if (monthSummary.warning_alerts > 0) alertText += `，预警${monthSummary.warning_alerts}条`;
      if (monthSummary.water_level_alerts > 0) alertText += `，水位告警${monthSummary.water_level_alerts}条`;
      if (monthSummary.rainfall_alerts > 0) alertText += `，雨量告警${monthSummary.rainfall_alerts}条`;
      if (monthSummary.device_alerts > 0) alertText += `，设备离线告警${monthSummary.device_alerts}条`;
      alertText += `；已闭环${monthSummary.closed_alerts || 0}条，待闭环${monthSummary.open_alerts || 0}条`;
      summaryParts.push(alertText);
    } else {
      summaryParts.push(`本月无告警产生，运行良好`);
    }

    summaryParts.push(`本月完成人工巡查${inspectionSummary.total_inspections || 0}次，覆盖${inspectionSummary.inspected_points || 0}个站点`);

    const pendingAlerts = monthSummary.open_alerts || 0;
    if (pendingAlerts > 0 || offlinePoints.length > 0) {
      let pendingText = `⚠️ 未闭环事项：`;
      if (pendingAlerts > 0) pendingText += `待处理告警${pendingAlerts}条`;
      if (offlinePoints.length > 0) {
        const offlineNames = offlinePoints.map(p => p.name).join('、');
        pendingText += `${pendingAlerts > 0 ? '，' : ''}离线设备${offlinePoints.length}个(${offlineNames})`;
      }
      pendingText += `，请相关人员跟进处理`;
      summaryParts.push(pendingText);
    } else {
      summaryParts.push(`✅ 本月所有事项均已闭环，系统运行正常`);
    }

    const summary = summaryParts.join('。');

    const pendingAlertsDetail = all<any>(`
      SELECT a.id, a.title, a.alert_type, a.alert_level, a.status,
             a.report_time, a.created_at,
             mp.name as point_name, mp.code as point_code, mp.type as point_type,
             a.confirmed_by, a.assigned_to
      FROM alerts a
      JOIN monitoring_points mp ON a.point_id = mp.id
      WHERE a.status IN ('pending', 'confirmed', 'assigned')
      ORDER BY 
        CASE a.alert_level WHEN 'critical' THEN 1 WHEN 'warning' THEN 2 ELSE 3 END,
        a.created_at DESC
    `);

    const alertTypeLabels: Record<string, string> = {
      water_level: '水位超限',
      rainfall: '雨量突增',
      device_offline: '设备离线'
    };

    const alertLevelLabels: Record<string, string> = {
      critical: '紧急',
      warning: '预警'
    };

    const statusLabels: Record<string, string> = {
      pending: '待确认',
      confirmed: '已确认',
      assigned: '已转派'
    };

    const overdueWorkOrders = all<any>(`
      SELECT wo.id, wo.title, wo.status, wo.priority, wo.work_order_type,
             wo.assignee, wo.creator, wo.expected_finish_at, wo.created_at,
             mp.name as point_name, mp.code as point_code, mp.type as point_type,
             mp.district, mp.responsibility_area, mp.person_in_charge,
             (CAST(strftime('%s','now','localtime') AS INTEGER) - CAST(strftime('%s', wo.expected_finish_at) AS INTEGER)) / 60 as overdue_minutes
      FROM work_orders wo
      JOIN monitoring_points mp ON wo.point_id = mp.id
      WHERE wo.expected_finish_at IS NOT NULL
        AND wo.status NOT IN ('accepted', 'closed')
        AND wo.expected_finish_at < datetime('now', 'localtime')
      ORDER BY wo.expected_finish_at ASC
    `);

    const workOrderStatusLabels: Record<string, string> = {
      created: '已创建',
      assigned: '已派工',
      in_progress: '处理中',
      resolved: '待验收',
      accepted: '已验收',
      closed: '已关闭'
    };

    const workOrderPriorityLabels: Record<string, string> = {
      low: '低',
      normal: '普通',
      high: '高',
      urgent: '紧急'
    };

    const groupedRiskByType: Record<string, any> = {};
    ['river', 'reservoir', 'pumping_station'].forEach(type => {
      groupedRiskByType[type] = {
        type_name: typeLabels[type],
        over_warning: [...overWarningPointsMonth, ...overCriticalPointsMonth].filter(p => p.type === type),
        offline: offlinePoints.filter(p => p.type === type),
        pending_alerts: pendingAlertsDetail.filter(a => a.point_type === type),
        overdue_work_orders: overdueWorkOrders.filter(w => w.point_type === type)
      };
    });

    const reportTextParts: string[] = [];
    reportTextParts.push(`┏━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┓`);
    reportTextParts.push(`┃      ${monthName} 智慧水利月报汇报              ┃`);
    reportTextParts.push(`┗━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┛`);
    reportTextParts.push('');
    reportTextParts.push(`【月度总体情况】`);
    reportTextParts.push(`  • 监测站点总数：${(points as any[]).length} 个`);
    reportTextParts.push(`  • 本月超警站点：${overWarningPointsMonth.length + overCriticalPointsMonth.length} 个（紧急${overCriticalPointsMonth.length}个，预警${overWarningPointsMonth.length}个）`);
    if (rainSummary.total_rainfall) {
      reportTextParts.push(`  • 本月累计降雨：${Number(rainSummary.total_rainfall).toFixed(1)} 毫米，最大日降雨 ${Number(rainSummary.max_daily_rainfall || 0).toFixed(1)} 毫米`);
    }
    reportTextParts.push(`  • 本月告警：${monthSummary.total_alerts || 0} 条（水位${monthSummary.water_level_alerts || 0}、雨量${monthSummary.rainfall_alerts || 0}、设备${monthSummary.device_alerts || 0}）`);
    reportTextParts.push(`  • 闭环情况：已闭环${monthSummary.closed_alerts || 0}条，待闭环${pendingAlerts}条`);
    reportTextParts.push(`  • 超时工单：${overdueWorkOrders.length} 条`);
    reportTextParts.push(`  • 人工巡查：${inspectionSummary.total_inspections || 0} 次，覆盖 ${inspectionSummary.inspected_points || 0} 个站点`);
    reportTextParts.push('');

    ['river', 'reservoir', 'pumping_station'].forEach(type => {
      const group = groupedRiskByType[type];
      reportTextParts.push(`【${group.type_name}站点月度风险分析】`);
      
      if (group.over_warning.length === 0 && group.offline.length === 0 && group.pending_alerts.length === 0 && group.overdue_work_orders.length === 0) {
        reportTextParts.push(`  • 运行状态：✅ 本月运行良好，无异常风险点`);
      } else {
        if (group.over_warning.length > 0) {
          reportTextParts.push(`  • 🔴 月度超警站点（${group.over_warning.length}个）：`);
          group.over_warning.forEach((p: any) => {
            const isCritical = overCriticalPointsMonth.some(c => c.name === p.name);
            reportTextParts.push(`    - ${p.name}：月内最高${p.max_level}米（${isCritical ? '超保证水位' : '超警戒水位'}${p.threshold}米）`);
          });
        }
        if (group.offline.length > 0) {
          reportTextParts.push(`  • ⚠️ 当前离线设备（${group.offline.length}个）：`);
          group.offline.forEach((p: any) => {
            reportTextParts.push(`    - ${p.name}：最后上报 ${p.last_report_time}`);
          });
        }
        if (group.pending_alerts.length > 0) {
          reportTextParts.push(`  • ⏳ 未闭环告警（${group.pending_alerts.length}条）：`);
          group.pending_alerts.forEach((a: any) => {
            const owner = a.assigned_to || a.confirmed_by || '未分配';
            reportTextParts.push(`    - [${alertLevelLabels[a.alert_level]}] ${a.point_name} - ${a.title}`);
            reportTextParts.push(`      状态：${statusLabels[a.status]}，负责人：${owner}`);
          });
        }
        if (group.overdue_work_orders.length > 0) {
          reportTextParts.push(`  • 🚨 超时工单（${group.overdue_work_orders.length}条）：`);
          group.overdue_work_orders.forEach((w: any) => {
            reportTextParts.push(`    - [${workOrderPriorityLabels[w.priority] || w.priority}] ${w.point_name} - ${w.title}`);
            reportTextParts.push(`      状态：${workOrderStatusLabels[w.status] || w.status}，处理人：${w.assignee || '未分配'}，已超时${Math.max(0, w.overdue_minutes || 0)}分钟`);
          });
        }
      }
      reportTextParts.push('');
    });

    if (pendingAlertsDetail.length > 0) {
      reportTextParts.push(`【当前未闭环告警清单】`);
      pendingAlertsDetail.forEach((a: any, i: number) => {
        const owner = a.assigned_to || a.confirmed_by || '待分配负责人';
        reportTextParts.push(`  ${i + 1}. [${alertLevelLabels[a.alert_level]}] ${a.point_name}`);
        reportTextParts.push(`     类型：${alertTypeLabels[a.alert_type] || a.alert_type}`);
        reportTextParts.push(`     标题：${a.title}`);
        reportTextParts.push(`     状态：${statusLabels[a.status]}`);
        reportTextParts.push(`     负责人：${owner}`);
        reportTextParts.push(`     创建时间：${a.created_at}`);
        reportTextParts.push('');
      });
    } else {
      reportTextParts.push(`【当前未闭环告警清单】✅ 本月无待处理告警`);
      reportTextParts.push('');
    }

    if (overdueWorkOrders.length > 0) {
      reportTextParts.push(`【超时未处理工单清单】`);
      overdueWorkOrders.forEach((w: any, i: number) => {
        reportTextParts.push(`  ${i + 1}. [${workOrderPriorityLabels[w.priority] || w.priority}] ${w.point_name}`);
        reportTextParts.push(`     标题：${w.title}`);
        reportTextParts.push(`     状态：${workOrderStatusLabels[w.status] || w.status}`);
        reportTextParts.push(`     处理人：${w.assignee || '未分配'}`);
        reportTextParts.push(`     预计完成：${w.expected_finish_at}`);
        reportTextParts.push(`     已超时：${Math.max(0, w.overdue_minutes || 0)} 分钟`);
        reportTextParts.push('');
      });
    } else {
      reportTextParts.push(`【超时未处理工单清单】✅ 本月无超时工单`);
      reportTextParts.push('');
    }

    reportTextParts.push(`【下月工作重点】`);
    if (overCriticalPointsMonth.length > 0) {
      reportTextParts.push(`  • 针对超保证水位站点，完善防汛应急预案和物资储备`);
    }
    if (offlinePoints.length > 0) {
      reportTextParts.push(`  • 优先解决 ${offlinePoints.length} 个离线设备问题，提升在线率`);
    }
    if (pendingAlerts > 0) {
      reportTextParts.push(`  • 重点跟进 ${pendingAlerts} 条未闭环告警，明确责任人和完成时限`);
    }
    if (overdueWorkOrders.length > 0) {
      reportTextParts.push(`  • ⚠️ 集中督办 ${overdueWorkOrders.length} 条超时工单，纳入月度考核`);
    }
    reportTextParts.push(`  • 继续做好日常巡查，加强降雨和汛期监测预警`);
    if (overCriticalPointsMonth.length === 0 && offlinePoints.length === 0 && pendingAlerts === 0 && overdueWorkOrders.length === 0) {
      reportTextParts.push(`  • 本月运行良好，继续保持常态化运维管理`);
    }

    const monthSlaStart = startDate + ' 00:00:00';
    const monthSlaEnd = endDate + ' 23:59:59';

    const monthWorkOrders = all<any>(`
      SELECT wo.*, mp.name as point_name, mp.type as point_type, mp.district, mp.responsibility_area
      FROM work_orders wo
      JOIN monitoring_points mp ON wo.point_id = mp.id
      WHERE wo.created_at >= ? AND wo.created_at <= ?
    `, [monthSlaStart, monthSlaEnd]);

    let monthSlaSummary: any = null;
    let monthSlaRankingByPoint: any[] = [];
    let monthSlaRankingByAssignee: any[] = [];

    if (monthWorkOrders.length > 0) {
      const mWoIds = monthWorkOrders.map((w: any) => w.id);
      let mOps: any[] = [];
      if (mWoIds.length > 0) {
        const ph = mWoIds.map(() => '?').join(',');
        mOps = all<any>(`SELECT * FROM work_order_operations WHERE work_order_id IN (${ph}) ORDER BY created_at`, mWoIds);
      }
      const mOpsByWo = new Map<string, any[]>();
      mOps.forEach((op: any) => {
        if (!mOpsByWo.has(op.work_order_id)) mOpsByWo.set(op.work_order_id, []);
        mOpsByWo.get(op.work_order_id)!.push(op);
      });

      const mSlaList = monthWorkOrders.map((wo: any) => {
        const ops = mOpsByWo.get(wo.id) || [];
        const assigns = ops.filter((o: any) => o.operation_type === 'assign');
        const starts = ops.filter((o: any) => o.operation_type === 'start');
        const resolves = ops.filter((o: any) => o.operation_type === 'resolve');
        const firstAssign = assigns[0]?.created_at || wo.assigned_at || wo.created_at;
        const firstStart = starts[0]?.created_at;
        const firstResolve = resolves[0]?.created_at;
        const respMin = firstStart && firstAssign
          ? Math.max(0, Math.floor((new Date(firstStart).getTime() - new Date(firstAssign).getTime()) / 60000))
          : null;
        const handleMin = firstResolve && firstStart
          ? Math.max(0, Math.floor((new Date(firstResolve).getTime() - new Date(firstStart).getTime()) / 60000))
          : null;
        const isOverdue = wo.expected_finish_at && firstResolve
          ? new Date(wo.expected_finish_at).getTime() < new Date(firstResolve).getTime()
          : false;
        const isCompleted = ['accepted', 'closed'].includes(wo.status);
        return {
          id: wo.id, assignee: wo.assignee, point_id: wo.point_id, point_name: wo.point_name,
          point_type: wo.point_type, district: wo.district, responsibility_area: wo.responsibility_area,
          priority: wo.priority, status: wo.status,
          response_minutes: respMin, handle_minutes: handleMin,
          is_overdue: isOverdue, is_completed: isCompleted
        };
      });

      const completedM = mSlaList.filter((s: any) => s.is_completed);
      const respV = completedM.filter((s: any) => s.response_minutes !== null).map((s: any) => s.response_minutes);
      const handleV = completedM.filter((s: any) => s.handle_minutes !== null).map((s: any) => s.handle_minutes);
      const avg = (arr: number[]) => arr.length > 0 ? Math.round(arr.reduce((a, b) => a + b, 0) / arr.length) : 0;

      monthSlaSummary = {
        total: mSlaList.length,
        completed: completedM.length,
        completion_rate: mSlaList.length > 0 ? Math.round((completedM.length / mSlaList.length) * 100) : 0,
        overdue_count: mSlaList.filter((s: any) => s.is_overdue).length,
        overdue_rate: completedM.length > 0
          ? Math.round((mSlaList.filter((s: any) => s.is_overdue).length / completedM.length) * 100) : 0,
        avg_response_minutes: avg(respV),
        avg_handle_minutes: avg(handleV)
      };

      const byPoint = new Map<string, any[]>();
      mSlaList.forEach((s: any) => {
        const key = s.point_id + '|' + s.point_name;
        if (!byPoint.has(key)) byPoint.set(key, []);
        byPoint.get(key)!.push(s);
      });
      monthSlaRankingByPoint = Array.from(byPoint.entries()).map(([key, items]) => {
        const [pid, pname] = key.split('|');
        const done = items.filter((s: any) => s.is_completed);
        const rv = done.filter((s: any) => s.response_minutes !== null).map((s: any) => s.response_minutes);
        const hv = done.filter((s: any) => s.handle_minutes !== null).map((s: any) => s.handle_minutes);
        return {
          point_id: pid, point_name: pname,
          total: items.length,
          completed: done.length,
          completion_rate: items.length > 0 ? Math.round((done.length / items.length) * 100) : 0,
          overdue_count: items.filter((s: any) => s.is_overdue).length,
          avg_response_minutes: avg(rv),
          avg_handle_minutes: avg(hv)
        };
      }).sort((a, b) => b.overdue_count - a.overdue_count || b.total - a.total);

      const byAssignee = new Map<string, any[]>();
      mSlaList.forEach((s: any) => {
        const key = s.assignee || '未分配';
        if (!byAssignee.has(key)) byAssignee.set(key, []);
        byAssignee.get(key)!.push(s);
      });
      monthSlaRankingByAssignee = Array.from(byAssignee.entries()).map(([name, items]) => {
        const done = items.filter((s: any) => s.is_completed);
        const rv = done.filter((s: any) => s.response_minutes !== null).map((s: any) => s.response_minutes);
        const hv = done.filter((s: any) => s.handle_minutes !== null).map((s: any) => s.handle_minutes);
        return {
          assignee: name,
          total: items.length,
          completed: done.length,
          completion_rate: items.length > 0 ? Math.round((done.length / items.length) * 100) : 0,
          overdue_count: items.filter((s: any) => s.is_overdue).length,
          avg_response_minutes: avg(rv),
          avg_handle_minutes: avg(hv)
        };
      }).sort((a, b) => b.completed - a.completed || a.avg_response_minutes - b.avg_response_minutes);
    }

    const reportText = reportTextParts.join('\n');

    return success(res, {
      year: targetYear,
      month: targetMonth,
      month_name: monthName,
      start_date: startDate,
      end_date: endDate,
      summary: summary,
      summary_parts: summaryParts,
      report_text: reportText,
      report_text_parts: reportTextParts,
      grouped_risks: groupedRiskByType,
      pending_alerts_detail: pendingAlertsDetail,
      overdue_work_orders: overdueWorkOrders,
      work_order_statistics: { total_overdue: overdueWorkOrders.length },
      sla_summary: monthSlaSummary,
      sla_ranking_by_point: monthSlaRankingByPoint,
      sla_ranking_by_assignee: monthSlaRankingByAssignee,
      points,
      daily_water_stats: dailyWaterStats,
      daily_alert_stats: alertStats,
      month_summary: monthSummary,
      inspection_summary: inspectionSummary,
      rainfall_summary: rainSummary,
      over_warning_points: overWarningPointsMonth,
      over_critical_points: overCriticalPointsMonth,
      offline_points: offlinePoints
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
