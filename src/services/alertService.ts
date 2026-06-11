import { get, run, all } from '../database/connection';
import { generateId, getCurrentTime } from '../utils/common';

export interface AlertThreshold {
  warning_water_level?: number;
  critical_water_level?: number;
  warning_rainfall?: number;
}

export function checkWaterLevelAlert(
  pointId: string,
  pointName: string,
  waterLevel: number,
  thresholds: AlertThreshold
): any | null {
  let alertLevel: string | null = null;
  let title = '';
  let content = '';
  let threshold = 0;

  if (thresholds.critical_water_level && waterLevel >= thresholds.critical_water_level) {
    alertLevel = 'critical';
    title = `${pointName}水位超保证水位`;
    content = `${pointName}当前水位${waterLevel}米，超过保证水位${thresholds.critical_water_level}米，请立即采取应急措施！`;
    threshold = thresholds.critical_water_level;
  } else if (thresholds.warning_water_level && waterLevel >= thresholds.warning_water_level) {
    alertLevel = 'warning';
    title = `${pointName}水位超警戒水位`;
    content = `${pointName}当前水位${waterLevel}米，超过警戒水位${thresholds.warning_water_level}米，请加强巡查！`;
    threshold = thresholds.warning_water_level;
  }

  if (!alertLevel) return null;

  return {
    id: generateId(),
    pointId,
    alertType: 'water_level',
    alertLevel,
    title,
    content,
    value: waterLevel,
    threshold,
    status: 'pending',
    reportTime: getCurrentTime()
  };
}

export function checkRainfallAlert(
  pointId: string,
  pointName: string,
  rainfall1h: number,
  thresholds: AlertThreshold
): any | null {
  if (!thresholds.warning_rainfall || rainfall1h < thresholds.warning_rainfall) {
    return null;
  }

  let alertLevel = 'warning';
  const ratio = rainfall1h / thresholds.warning_rainfall;
  if (ratio >= 2) {
    alertLevel = 'critical';
  }

  return {
    id: generateId(),
    pointId,
    alertType: 'rainfall',
    alertLevel,
    title: `${pointName}降雨量突增`,
    content: `${pointName}近1小时降雨量${rainfall1h}毫米，超过阈值${thresholds.warning_rainfall}毫米，请防范山洪、内涝等灾害！`,
    value: rainfall1h,
    threshold: thresholds.warning_rainfall,
    status: 'pending',
    reportTime: getCurrentTime()
  };
}

export function checkDeviceOffline(
  pointId: string,
  pointName: string,
  lastReportTime: string,
  offlineMinutes: number = 30
): any | null {
  const lastTime = new Date(lastReportTime).getTime();
  const now = Date.now();
  const diffMinutes = (now - lastTime) / (1000 * 60);

  if (diffMinutes < offlineMinutes) return null;

  return {
    id: generateId(),
    pointId,
    alertType: 'device_offline',
    alertLevel: 'warning',
    title: `${pointName}设备离线`,
    content: `${pointName}监测设备已离线${Math.floor(diffMinutes)}分钟，最后上报时间：${lastReportTime}`,
    value: diffMinutes,
    threshold: offlineMinutes,
    status: 'pending',
    reportTime: getCurrentTime()
  };
}

export function createAlert(alert: any): void {
  const existing = get<any>(`
    SELECT id FROM alerts 
    WHERE point_id = ? AND alert_type = ? AND status = 'pending'
    ORDER BY created_at DESC LIMIT 1
  `, [alert.pointId, alert.alertType]);

  if (existing) return;

  run(`
    INSERT INTO alerts 
      (id, point_id, alert_type, alert_level, title, content, value, threshold, status, report_time)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `, [
    alert.id, alert.pointId, alert.alertType, alert.alertLevel,
    alert.title, alert.content, alert.value, alert.threshold,
    alert.status, alert.reportTime
  ]);
}

export function processWaterLevelAlert(
  pointId: string,
  waterLevel: number
): void {
  const point = get<any>('SELECT * FROM monitoring_points WHERE id = ?', [pointId]);
  if (!point) return;

  const alert = checkWaterLevelAlert(point.id, point.name, waterLevel, {
    warning_water_level: point.warning_water_level,
    critical_water_level: point.critical_water_level
  });

  if (alert) {
    createAlert(alert);
  }
}

export function processRainfallAlert(
  pointId: string,
  rainfall1h: number
): void {
  const point = get<any>('SELECT * FROM monitoring_points WHERE id = ?', [pointId]);
  if (!point) return;

  const alert = checkRainfallAlert(point.id, point.name, rainfall1h, {
    warning_rainfall: point.warning_rainfall
  });

  if (alert) {
    createAlert(alert);
  }
}
