import { get, all, run } from '../database/connection';
import { checkDeviceOffline, createAlert } from './alertService';
import { v4 as uuidv4 } from 'uuid';
import { getCurrentTime } from '../utils/common';

let monitorTimer: NodeJS.Timeout | null = null;
const CHECK_INTERVAL = 5 * 60 * 1000;
const OFFLINE_THRESHOLD_MINUTES = 30;

export function startDeviceMonitor(): void {
  if (monitorTimer) {
    console.log('[设备监控] 监控任务已在运行');
    return;
  }

  console.log(`[设备监控] 启动设备离线监控，检测间隔 ${CHECK_INTERVAL / 1000}秒，离线阈值 ${OFFLINE_THRESHOLD_MINUTES}分钟`);
  
  checkOfflineDevices();
  
  monitorTimer = setInterval(() => {
    checkOfflineDevices();
  }, CHECK_INTERVAL);
}

export function stopDeviceMonitor(): void {
  if (monitorTimer) {
    clearInterval(monitorTimer);
    monitorTimer = null;
    console.log('[设备监控] 停止设备监控任务');
  }
}

export function checkOfflineDevices(): void {
  try {
    const now = Date.now();
    const activePoints = all<any>(`
      SELECT id, name, code, type, device_status, last_report_time
      FROM monitoring_points
      WHERE status = 'active'
    `);

    for (const point of activePoints) {
      if (!point.last_report_time) {
        continue;
      }

      const lastTime = new Date(point.last_report_time).getTime();
      const diffMinutes = (now - lastTime) / (1000 * 60);

      if (diffMinutes >= OFFLINE_THRESHOLD_MINUTES) {
        const existingOpen = get<any>(`
          SELECT id, status FROM alerts 
          WHERE point_id = ? AND alert_type = 'device_offline' AND status IN ('pending', 'confirmed', 'assigned')
          ORDER BY created_at DESC
          LIMIT 1
        `, [point.id]);

        if (!existingOpen) {
          const alert = checkDeviceOffline(
            point.id, point.name, point.last_report_time, OFFLINE_THRESHOLD_MINUTES
          );
          if (alert) {
            createAlert(alert);
            console.log(`[设备监控] ${point.name}(${point.code}) 设备已离线 ${Math.floor(diffMinutes)} 分钟，已生成告警`);
          }
        }

        if (point.device_status !== 'offline') {
          run(`
            UPDATE monitoring_points 
            SET device_status = 'offline'
            WHERE id = ?
          `, [point.id]);
        }
      }
    }
  } catch (err) {
    console.error('[设备监控] 检测失败:', err);
  }
}

export function updateDeviceOnline(pointId: string, reportTime?: string): void {
  try {
    const point = get<any>(`
      SELECT id, name, device_status, last_report_time FROM monitoring_points WHERE id = ?
    `, [pointId]);
    
    if (!point) return;

    const actualReportTime = reportTime || getCurrentTime();

    const pendingOfflineAlert = get<any>(`
      SELECT id, status FROM alerts 
      WHERE point_id = ? AND alert_type = 'device_offline' AND status IN ('pending', 'confirmed', 'assigned')
      ORDER BY created_at DESC
      LIMIT 1
    `, [pointId]);

    if (pendingOfflineAlert) {
      const now = getCurrentTime();

      run(`
        UPDATE alerts 
        SET status = 'closed', closed_by = 'system', closed_at = ?, close_reason = '设备恢复在线，自动关闭'
        WHERE id = ?
      `, [now, pendingOfflineAlert.id]);

      run(`
        INSERT INTO alert_operations (id, alert_id, operation_type, operator, remark)
        VALUES (?, ?, 'auto_recover', 'system', ?)
      `, [uuidv4(), pendingOfflineAlert.id, `设备于 ${now} 恢复正常上报，告警自动关闭`]);

      run(`
        UPDATE monitoring_points 
        SET last_recovery_time = ?
        WHERE id = ?
      `, [now, pointId]);

      console.log(`[设备监控] ${point.name} 恢复在线，已自动关闭设备离线告警`);
    }

    run(`
      UPDATE monitoring_points 
      SET device_status = 'online', last_report_time = ?
      WHERE id = ?
    `, [actualReportTime, pointId]);

  } catch (err) {
    console.error('[设备监控] 更新设备在线状态失败:', err);
  }
}

export function getOfflineMinutes(point: any): number {
  if (!point.last_report_time) return 0;
  const lastTime = new Date(point.last_report_time).getTime();
  return Math.floor((Date.now() - lastTime) / (1000 * 60));
}

export function getDeviceHealth(pointId: string): any {
  const point = get<any>(`
    SELECT id, name, code, type, location, device_status, 
           last_report_time, last_recovery_time, warning_water_level, critical_water_level, warning_rainfall
    FROM monitoring_points 
    WHERE id = ?
  `, [pointId]);

  if (!point) return null;

  const offlineMinutes = point.device_status === 'offline' ? getOfflineMinutes(point) : 0;

  const currentAlert = get<any>(`
    SELECT a.*, mp.name as point_name
    FROM alerts a
    JOIN monitoring_points mp ON a.point_id = mp.id
    WHERE a.point_id = ? AND a.status IN ('pending', 'confirmed', 'assigned')
    ORDER BY 
      CASE a.alert_level WHEN 'critical' THEN 1 WHEN 'warning' THEN 2 ELSE 3 END,
      a.created_at DESC
    LIMIT 1
  `, [pointId]);

  const lastRecovery = point.last_recovery_time;

  let suggestedAction = '';
  if (point.device_status === 'offline') {
    if (offlineMinutes >= 120) {
      suggestedAction = '设备离线超过2小时，请立即安排运维人员现场排查，优先检查供电和网络连接';
    } else if (offlineMinutes >= 60) {
      suggestedAction = '设备离线超过1小时，请联系值班人员确认设备状态，准备现场维护';
    } else {
      suggestedAction = '设备离线，请远程检查设备连接状态，持续观察是否自动恢复';
    }
  } else if (currentAlert) {
    if (currentAlert.alert_type === 'water_level') {
      suggestedAction = currentAlert.alert_level === 'critical' 
        ? '水位超保证水位，请立即启动防汛应急预案，组织下游人员转移准备'
        : '水位超警戒水位，请加强堤防巡查，做好防汛物资准备';
    } else if (currentAlert.alert_type === 'rainfall') {
      suggestedAction = currentAlert.alert_level === 'critical'
        ? '降雨量严重超标，请警惕山洪滑坡等次生灾害，通知下游区域做好防范'
        : '降雨量超标，请加强巡查，关注水位变化趋势';
    } else {
      suggestedAction = '存在未处理告警，请相关人员尽快处置';
    }
  } else {
    const lastWater = get<any>(`
      SELECT water_level, report_time FROM water_level_records 
      WHERE point_id = ? ORDER BY report_time DESC LIMIT 1
    `, [pointId]);
    
    if (lastWater && lastWater.water_level >= point.warning_water_level * 0.9) {
      suggestedAction = '水位接近警戒值，请密切关注水情变化，做好预警准备';
    } else {
      suggestedAction = '设备运行正常，数据上报稳定，继续保持日常巡检';
    }
  }

  return {
    point_id: point.id,
    point_name: point.name,
    point_code: point.code,
    point_type: point.type,
    location: point.location,
    device_status: point.device_status,
    last_report_time: point.last_report_time,
    offline_minutes: offlineMinutes,
    last_recovery_time: lastRecovery,
    current_alert: currentAlert,
    suggested_action: suggestedAction,
    health_score: calculateHealthScore(point, currentAlert, offlineMinutes)
  };
}

function calculateHealthScore(point: any, currentAlert: any, offlineMinutes: number): number {
  let score = 100;

  if (point.device_status === 'offline') {
    if (offlineMinutes >= 120) score -= 60;
    else if (offlineMinutes >= 60) score -= 40;
    else score -= 20;
  }

  if (currentAlert) {
    if (currentAlert.alert_level === 'critical') score -= 40;
    else if (currentAlert.alert_level === 'warning') score -= 20;
  }

  if (!point.last_report_time) score -= 10;

  return Math.max(0, score);
}

export function getAllDevicesHealth(): any[] {
  const points = all<any>(`
    SELECT id, name, code, type, location, device_status, 
           last_report_time, last_recovery_time, warning_water_level, critical_water_level, warning_rainfall
    FROM monitoring_points
    WHERE status = 'active'
    ORDER BY type, name
  `);

  return points.map(p => {
    const health = getDeviceHealth(p.id);
    return health;
  });
}

export default {
  startDeviceMonitor,
  stopDeviceMonitor,
  checkOfflineDevices,
  updateDeviceOnline,
  getDeviceHealth,
  getAllDevicesHealth,
  getOfflineMinutes
};

function countDistinctDates(times: string[]): number {
  const set = new Set<string>();
  times.forEach(t => { if (t) set.add(t.substring(0, 10)); });
  return set.size;
}

export function getDeviceHealthTrend(pointId: string, range: '24h' | '7d' = '24h'): any {
  const point = get<any>(`
    SELECT id, name, code, type, location, device_status,
           last_report_time, last_recovery_time, district,
           responsibility_area, person_in_charge
    FROM monitoring_points WHERE id = ? AND status = 'active'
  `, [pointId]);
  if (!point) return null;

  const now = Date.now();
  const rangeMs = range === '24h' ? 24 * 60 * 60 * 1000 : 7 * 24 * 60 * 60 * 1000;
  const startTime = new Date(now - rangeMs).toISOString().replace('T', ' ').substring(0, 19);

  const waterReports = all<any>(`SELECT report_time FROM water_level_records WHERE point_id = ? AND report_time >= ?`, [pointId, startTime]);
  const rainReports = all<any>(`SELECT report_time FROM rainfall_records WHERE point_id = ? AND report_time >= ?`, [pointId, startTime]);
  const gateReports = all<any>(`SELECT report_time FROM gate_status_records WHERE point_id = ? AND report_time >= ?`, [pointId, startTime]);
  const allReportTimes = [...waterReports, ...rainReports, ...gateReports].map(r => r.report_time).filter(Boolean);

  const reportsPerHour: Record<string, number> = {};
  allReportTimes.forEach(t => {
    const key = t.substring(0, 13) + ':00:00';
    reportsPerHour[key] = (reportsPerHour[key] || 0) + 1;
  });

  const distinctHoursWithReport = Object.keys(reportsPerHour).length;
  const totalHours = range === '24h' ? 24 : 7 * 24;
  const onlineRate = Math.min(100, Math.round((distinctHoursWithReport / totalHours) * 100));

  const offlineAlerts = all<any>(`
    SELECT created_at FROM alerts
    WHERE point_id = ? AND alert_type = 'device_offline' AND created_at >= ?
    ORDER BY created_at
  `, [pointId, startTime]);

  const offlineCount = offlineAlerts.length;

  const recoveries = all<any>(`
    SELECT ao.created_at FROM alert_operations ao
    JOIN alerts a ON ao.alert_id = a.id
    WHERE a.point_id = ? AND ao.operation_type = 'auto_recover' AND ao.created_at >= ?
  `, [pointId, startTime]);
  const recoveryCount = recoveries.length;

  const alertTypeStatsRaw = all<any>(`
    SELECT alert_type, alert_level, COUNT(*) as cnt
    FROM alerts WHERE point_id = ? AND created_at >= ?
    GROUP BY alert_type, alert_level
    ORDER BY cnt DESC
  `, [pointId, startTime]);

  const alertByType: Record<string, { total: number; critical: number; warning: number }> = {};
  alertTypeStatsRaw.forEach(row => {
    if (!alertByType[row.alert_type]) {
      alertByType[row.alert_type] = { total: 0, critical: 0, warning: 0 };
    }
    alertByType[row.alert_type].total += row.cnt;
    if (row.alert_level === 'critical') alertByType[row.alert_type].critical += row.cnt;
    if (row.alert_level === 'warning') alertByType[row.alert_type].warning += row.cnt;
  });

  let mostCommonAlert: { alert_type: string; count: number } | null = null;
  if (alertTypeStatsRaw.length > 0) {
    const agg: Record<string, number> = {};
    alertTypeStatsRaw.forEach(r => { agg[r.alert_type] = (agg[r.alert_type] || 0) + r.cnt; });
    const sorted = Object.entries(agg).sort((a, b) => b[1] - a[1]);
    mostCommonAlert = { alert_type: sorted[0][0], count: sorted[0][1] };
  }

  const workOrders = all<any>(`
    SELECT status, COUNT(*) as cnt FROM work_orders
    WHERE point_id = ? AND created_at >= ? GROUP BY status
  `, [pointId, startTime]);

  return {
    point_id: point.id,
    point_name: point.name,
    point_code: point.code,
    point_type: point.type,
    range,
    district: point.district,
    responsibility_area: point.responsibility_area,
    person_in_charge: point.person_in_charge,
    current_device_status: point.device_status,
    last_report_time: point.last_report_time,
    last_recovery_time: point.last_recovery_time,
    online_rate: onlineRate,
    hours_with_report: distinctHoursWithReport,
    total_hours: totalHours,
    offline_count: offlineCount,
    recovery_count: recoveryCount,
    total_alerts: alertTypeStatsRaw.reduce((s, r) => s + r.cnt, 0),
    alerts_by_type: alertByType,
    most_common_alert: mostCommonAlert,
    work_order_summary: workOrders,
    report_hourly_distribution: reportsPerHour
  };
}

export function getAllDevicesHealthTrend(range: '24h' | '7d' = '24h'): any[] {
  const points = all<any>(`SELECT id FROM monitoring_points WHERE status = 'active'`);
  return points.map(p => getDeviceHealthTrend(p.id, range)).filter(Boolean);
}

