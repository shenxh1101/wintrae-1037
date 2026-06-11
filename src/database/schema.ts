import { getDatabase, saveDatabase, run, all } from './connection';
import dbModule from './connection';

export async function initDatabase() {
  const db = await getDatabase();

  const createTablesSQL = `
    CREATE TABLE IF NOT EXISTS monitoring_points (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      code TEXT UNIQUE NOT NULL,
      type TEXT NOT NULL,
      category TEXT NOT NULL,
      location TEXT,
      longitude REAL,
      latitude REAL,
      warning_water_level REAL,
      critical_water_level REAL,
      normal_water_level REAL,
      warning_rainfall REAL DEFAULT 50,
      status TEXT DEFAULT 'active',
      device_status TEXT DEFAULT 'offline',
      last_report_time TEXT,
      description TEXT,
      is_drill INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now', 'localtime')),
      updated_at TEXT DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS water_level_records (
      id TEXT PRIMARY KEY,
      point_id TEXT NOT NULL,
      water_level REAL NOT NULL,
      flow_rate REAL,
      report_time TEXT NOT NULL,
      device_code TEXT,
      created_at TEXT DEFAULT (datetime('now', 'localtime')),
      FOREIGN KEY (point_id) REFERENCES monitoring_points(id)
    );

    CREATE TABLE IF NOT EXISTS rainfall_records (
      id TEXT PRIMARY KEY,
      point_id TEXT NOT NULL,
      rainfall REAL NOT NULL,
      rainfall_1h REAL,
      rainfall_3h REAL,
      rainfall_6h REAL,
      rainfall_24h REAL,
      report_time TEXT NOT NULL,
      device_code TEXT,
      created_at TEXT DEFAULT (datetime('now', 'localtime')),
      FOREIGN KEY (point_id) REFERENCES monitoring_points(id)
    );

    CREATE TABLE IF NOT EXISTS gate_status_records (
      id TEXT PRIMARY KEY,
      point_id TEXT NOT NULL,
      gate_no TEXT NOT NULL,
      opening REAL NOT NULL,
      status TEXT NOT NULL,
      flow_rate REAL,
      report_time TEXT NOT NULL,
      device_code TEXT,
      created_at TEXT DEFAULT (datetime('now', 'localtime')),
      FOREIGN KEY (point_id) REFERENCES monitoring_points(id)
    );

    CREATE TABLE IF NOT EXISTS alerts (
      id TEXT PRIMARY KEY,
      point_id TEXT NOT NULL,
      alert_type TEXT NOT NULL,
      alert_level TEXT NOT NULL,
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      value REAL,
      threshold REAL,
      status TEXT DEFAULT 'pending',
      confirmed_by TEXT,
      confirmed_at TEXT,
      assigned_to TEXT,
      assigned_at TEXT,
      closed_by TEXT,
      closed_at TEXT,
      close_reason TEXT,
      report_time TEXT NOT NULL,
      created_at TEXT DEFAULT (datetime('now', 'localtime')),
      FOREIGN KEY (point_id) REFERENCES monitoring_points(id)
    );

    CREATE TABLE IF NOT EXISTS alert_operations (
      id TEXT PRIMARY KEY,
      alert_id TEXT NOT NULL,
      operation_type TEXT NOT NULL,
      operator TEXT NOT NULL,
      remark TEXT,
      created_at TEXT DEFAULT (datetime('now', 'localtime')),
      FOREIGN KEY (alert_id) REFERENCES alerts(id)
    );

    CREATE TABLE IF NOT EXISTS inspection_records (
      id TEXT PRIMARY KEY,
      point_id TEXT NOT NULL,
      inspector TEXT NOT NULL,
      inspection_time TEXT NOT NULL,
      weather TEXT,
      water_level REAL,
      gate_status TEXT,
      overall_status TEXT,
      description TEXT,
      issues_found TEXT,
      created_at TEXT DEFAULT (datetime('now', 'localtime')),
      FOREIGN KEY (point_id) REFERENCES monitoring_points(id)
    );

    CREATE TABLE IF NOT EXISTS inspection_images (
      id TEXT PRIMARY KEY,
      inspection_id TEXT NOT NULL,
      image_url TEXT NOT NULL,
      description TEXT,
      created_at TEXT DEFAULT (datetime('now', 'localtime')),
      FOREIGN KEY (inspection_id) REFERENCES inspection_records(id)
    );

    CREATE TABLE IF NOT EXISTS api_logs (
      id TEXT PRIMARY KEY,
      method TEXT NOT NULL,
      path TEXT NOT NULL,
      query_params TEXT,
      request_body TEXT,
      response_status INTEGER,
      response_body TEXT,
      client_ip TEXT,
      user_agent TEXT,
      duration INTEGER,
      created_at TEXT DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS scheduling_suggestions (
      id TEXT PRIMARY KEY,
      point_id TEXT,
      suggestion_type TEXT NOT NULL,
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      priority TEXT DEFAULT 'normal',
      status TEXT DEFAULT 'pending',
      generated_at TEXT NOT NULL,
      created_at TEXT DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS duty_schedule (
      id TEXT PRIMARY KEY,
      duty_date TEXT NOT NULL,
      shift TEXT NOT NULL,
      duty_officer TEXT NOT NULL,
      contact_phone TEXT,
      team_members TEXT,
      notes TEXT,
      created_at TEXT DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS work_orders (
      id TEXT PRIMARY KEY,
      alert_id TEXT,
      point_id TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT,
      work_order_type TEXT NOT NULL,
      priority TEXT DEFAULT 'normal',
      status TEXT DEFAULT 'created',
      creator TEXT NOT NULL,
      assignee TEXT,
      assigned_at TEXT,
      expected_finish_at TEXT,
      actual_finish_at TEXT,
      site_result TEXT,
      acceptance_result TEXT,
      accepted_by TEXT,
      accepted_at TEXT,
      created_at TEXT DEFAULT (datetime('now', 'localtime')),
      updated_at TEXT DEFAULT (datetime('now', 'localtime')),
      FOREIGN KEY (alert_id) REFERENCES alerts(id),
      FOREIGN KEY (point_id) REFERENCES monitoring_points(id)
    );

    CREATE TABLE IF NOT EXISTS work_order_operations (
      id TEXT PRIMARY KEY,
      work_order_id TEXT NOT NULL,
      operation_type TEXT NOT NULL,
      operator TEXT NOT NULL,
      remark TEXT,
      created_at TEXT DEFAULT (datetime('now', 'localtime')),
      FOREIGN KEY (work_order_id) REFERENCES work_orders(id)
    );
  `;

  db.run(createTablesSQL);
  saveDatabase();

  const migrationSQLs = [
    `ALTER TABLE monitoring_points ADD COLUMN last_recovery_time TEXT`,
    `ALTER TABLE monitoring_points ADD COLUMN district TEXT`,
    `ALTER TABLE monitoring_points ADD COLUMN responsibility_area TEXT`,
    `ALTER TABLE monitoring_points ADD COLUMN person_in_charge TEXT`,
    `ALTER TABLE monitoring_points ADD COLUMN contact_phone TEXT`,
    `ALTER TABLE alerts ADD COLUMN work_order_id TEXT`,
    `ALTER TABLE monitoring_points ADD COLUMN is_drill INTEGER DEFAULT 0`
  ];
  for (const sql of migrationSQLs) {
    try {
      db.run(sql);
    } catch (e) {
    }
  }
  saveDatabase();

  console.log('数据库初始化完成');
}

export default initDatabase;
