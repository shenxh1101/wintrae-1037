import { get, all, run } from '../database/connection';
import { checkDeviceOffline, createAlert, checkWaterLevelAlert, checkRainfallAlert } from './alertService';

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
        const existingPending = get<any>(`
          SELECT id, status FROM alerts 
          WHERE point_id = ? AND alert_type = 'device_offline'
          ORDER BY created_at DESC
          LIMIT 1
        `, [point.id]);

        if (!existingPending || existingPending.status === 'closed') {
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

export function updateDeviceOnline(pointId: string): void {
  try {
    const point = get<any>(`
      SELECT id, name, device_status FROM monitoring_points WHERE id = ?
    `, [pointId]);
    
    if (!point) return;

    const pendingOfflineAlert = get<any>(`
      SELECT id, status FROM alerts 
      WHERE point_id = ? AND alert_type = 'device_offline' AND status IN ('pending', 'confirmed', 'assigned')
      ORDER BY created_at DESC
      LIMIT 1
    `, [pointId]);

    if (pendingOfflineAlert) {
      const { v4: uuidv4 } = require('uuid');
      const { getCurrentTime } = require('../utils/common');
      const now = getCurrentTime();

      run(`
        UPDATE alerts 
        SET status = 'closed', closed_by = 'system', closed_at = ?, close_reason = '设备恢复在线，自动关闭'
        WHERE id = ?
      `, [now, pendingOfflineAlert.id]);

      run(`
        INSERT INTO alert_operations (id, alert_id, operation_type, operator, remark)
        VALUES (?, ?, 'auto_recover', 'system', ?)
      `, [uuidv4(), pendingOfflineAlert.id, '设备恢复正常上报，告警自动关闭']);

      console.log(`[设备监控] ${point.name} 恢复在线，已自动关闭设备离线告警`);
    }

    if (point.device_status !== 'online') {
      run(`
        UPDATE monitoring_points 
        SET device_status = 'online', last_report_time = datetime('now', 'localtime')
        WHERE id = ?
      `, [pointId]);
    }
  } catch (err) {
    console.error('[设备监控] 更新设备在线状态失败:', err);
  }
}

export default {
  startDeviceMonitor,
  stopDeviceMonitor,
  checkOfflineDevices,
  updateDeviceOnline
};
