import { initDatabase } from './schema';
import { getDatabase, saveDatabase, run, get, all } from './connection';
import { v4 as uuidv4 } from 'uuid';
import dayjs from 'dayjs';

async function seedData() {
  await initDatabase();
  
  const countResult = get<any>('SELECT COUNT(*) as cnt FROM monitoring_points', []);
  const cnt = countResult?.cnt || 0;
  
  if (cnt > 0) {
    console.log('监测点数据已存在，跳过种子数据导入');
    return;
  }

  const points = [
    {
      id: uuidv4(),
      name: '长江南京站',
      code: 'CJ-NJ-001',
      type: 'river',
      category: 'large',
      location: '江苏省南京市鼓楼区',
      longitude: 118.7969,
      latitude: 32.0603,
      warning_water_level: 10.5,
      critical_water_level: 11.5,
      normal_water_level: 6.5,
      warning_rainfall: 80,
      status: 'active',
      device_status: 'online',
      description: '长江干流南京水文站'
    },
    {
      id: uuidv4(),
      name: '玄武湖水库',
      code: 'XWH-RES-001',
      type: 'reservoir',
      category: 'medium',
      location: '江苏省南京市玄武区',
      longitude: 118.7969,
      latitude: 32.07,
      warning_water_level: 12.5,
      critical_water_level: 13.5,
      normal_water_level: 10.0,
      warning_rainfall: 100,
      status: 'active',
      device_status: 'online',
      description: '玄武湖中型水库'
    },
    {
      id: uuidv4(),
      name: '秦淮新河泵站',
      code: 'QHX-PUMP-001',
      type: 'pumping_station',
      category: 'large',
      location: '江苏省南京市雨花台区',
      longitude: 118.77,
      latitude: 31.98,
      warning_water_level: 8.0,
      critical_water_level: 9.0,
      normal_water_level: 5.5,
      warning_rainfall: 70,
      status: 'active',
      device_status: 'online',
      description: '秦淮新河大型排涝泵站'
    },
    {
      id: uuidv4(),
      name: '滁河六合站',
      code: 'CH-LH-002',
      type: 'river',
      category: 'medium',
      location: '江苏省南京市六合区',
      longitude: 118.84,
      latitude: 32.35,
      warning_water_level: 9.0,
      critical_water_level: 10.0,
      normal_water_level: 5.0,
      warning_rainfall: 60,
      status: 'active',
      device_status: 'offline',
      description: '滁河六合水文站'
    },
    {
      id: uuidv4(),
      name: '石臼湖水库',
      code: 'SJL-RES-002',
      type: 'reservoir',
      category: 'large',
      location: '江苏省南京市溧水区',
      longitude: 118.90,
      latitude: 31.55,
      warning_water_level: 11.0,
      critical_water_level: 12.0,
      normal_water_level: 8.5,
      warning_rainfall: 120,
      status: 'active',
      device_status: 'online',
      description: '石臼湖大型水库'
    }
  ];

  for (const p of points) {
    run(`
      INSERT INTO monitoring_points 
        (id, name, code, type, category, location, longitude, latitude,
         warning_water_level, critical_water_level, normal_water_level,
         warning_rainfall, status, device_status, description)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, [
      p.id, p.name, p.code, p.type, p.category, p.location,
      p.longitude, p.latitude, p.warning_water_level,
      p.critical_water_level, p.normal_water_level,
      p.warning_rainfall, p.status, p.device_status, p.description
    ]);
  }

  const now = dayjs();

  for (const point of points) {
    for (let i = 0; i < 48; i++) {
      const reportTime = now.subtract(i * 30, 'minute').format('YYYY-MM-DD HH:mm:ss');
      
      const baseLevel = point.normal_water_level;
      const variation = (Math.random() - 0.3) * 2;
      const waterLevel = +(baseLevel + variation).toFixed(2);
      
      run(`
        INSERT INTO water_level_records 
          (id, point_id, water_level, flow_rate, report_time, device_code)
        VALUES (?, ?, ?, ?, ?, ?)
      `, [
        uuidv4(), point.id, waterLevel,
        +(Math.random() * 100).toFixed(2), reportTime, point.code + '-WL'
      ]);

      if (point.type !== 'pumping_station') {
        const rainfall = +(Math.random() * 15).toFixed(2);
        run(`
          INSERT INTO rainfall_records 
            (id, point_id, rainfall, rainfall_1h, rainfall_3h, rainfall_6h, 
             rainfall_24h, report_time, device_code)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `, [
          uuidv4(), point.id, rainfall,
          +(Math.random() * 20).toFixed(2),
          +(Math.random() * 40).toFixed(2),
          +(Math.random() * 60).toFixed(2),
          +(Math.random() * 100).toFixed(2),
          reportTime, point.code + '-RN'
        ]);
      }

      if (point.type === 'pumping_station' || point.type === 'reservoir') {
        const gateCount = point.type === 'pumping_station' ? 3 : 2;
        for (let g = 1; g <= gateCount; g++) {
          run(`
            INSERT INTO gate_status_records 
              (id, point_id, gate_no, opening, status, flow_rate, report_time, device_code)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          `, [
            uuidv4(), point.id, `G${g}`,
            +(Math.random() * 100).toFixed(1),
            Math.random() > 0.1 ? 'open' : 'closed',
            +(Math.random() * 50).toFixed(2),
            reportTime, point.code + '-GT'
          ]);
        }
      }
    }

    run(`
      UPDATE monitoring_points 
      SET last_report_time = ?, device_status = ?
      WHERE id = ?
    `, [now.format('YYYY-MM-DD HH:mm:ss'), point.device_status, point.id]);
  }

  const today = now.format('YYYY-MM-DD');
  const duties = [
    { date: today, shift: 'morning', officer: '张伟', phone: '13800138001', team: '李明,王芳' },
    { date: today, shift: 'afternoon', officer: '李强', phone: '13800138002', team: '赵刚,陈静' },
    { date: today, shift: 'night', officer: '王磊', phone: '13800138003', team: '刘洋,周敏' }
  ];

  for (const d of duties) {
    run(`
      INSERT OR REPLACE INTO duty_schedule 
        (id, duty_date, shift, duty_officer, contact_phone, team_members, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `, [
      uuidv4(), d.date, d.shift, d.officer, d.phone, d.team, ''
    ]);
  }

  console.log(`种子数据导入完成，共 ${points.length} 个监测点`);
  saveDatabase();
}

seedData().then(() => {
  console.log('数据库初始化脚本执行完毕');
  process.exit(0);
}).catch(err => {
  console.error('数据库初始化失败:', err);
  process.exit(1);
});
