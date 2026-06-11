const http = require('http');
const BASE = 'http://localhost:3000/api';

function req(method, path, body) {
  return new Promise((resolve, reject) => {
    const url = new URL(BASE + path);
    const options = {
      hostname: url.hostname,
      port: url.port,
      path: url.pathname + url.search,
      method,
      headers: { 'Content-Type': 'application/json' }
    };
    const reqObj = http.request(options, res => {
      let d = '';
      res.on('data', c => d += c);
      res.on('end', () => {
        try { resolve(JSON.parse(d)); } catch { resolve(d); }
      });
    });
    reqObj.on('error', reject);
    if (body) reqObj.write(JSON.stringify(body));
    reqObj.end();
  });
}

function log(title, data, depth = 2) {
  console.log(`\n=== ${title} ===`);
  console.log(JSON.stringify(data?.data ?? data, null, depth).slice(0, 3500));
}

async function main() {
  console.log('开始测试第四轮功能...');

  // 1. 创建3个监测点，分别带行政区、责任片区、负责人
  const points = [
    { code: 'R-001', name: '城东河道监测点', type: 'river', location: '东城区沿河路', warning_water_level: 3.5, critical_water_level: 4.2, warning_rainfall: 30, district: '东城区', responsibility_area: '城东防汛片A', person_in_charge: '张伟', contact_phone: '13800000001' },
    { code: 'S-002', name: '南湖水库监测点', type: 'reservoir', location: '南城区水库路', warning_water_level: 28, critical_water_level: 30, warning_rainfall: 40, district: '南城区', responsibility_area: '南湖运维片', person_in_charge: '李娜', contact_phone: '13800000002' },
    { code: 'P-003', name: '西郊泵站监测点', type: 'pumping_station', location: '西城区泵站路', warning_water_level: 5, critical_water_level: 6, warning_rainfall: 35, district: '西城区', responsibility_area: '城西防汛片A', person_in_charge: '王强', contact_phone: '13800000003' }
  ];
  const pointIds = [];
  for (const p of points) {
    const r = await req('POST', '/monitoring-points', p);
    log(`创建监测点: ${p.name}`, r, 3);
    pointIds.push(r.data.id);
  }

  // 2. 上报水位（一个超警戒、一个超保证、一个正常）
  const now = new Date();
  const t = (offsetMin = 0) => new Date(now.getTime() - offsetMin * 60000).toISOString().replace('T', ' ').slice(0, 19);

  // 城东：近24h各种值（造趋势）
  for (let h = 0; h < 24; h += 2) {
    await req('POST', '/water-level/report', { point_id: pointIds[0], water_level: 3.2 + Math.random() * 0.4, flow_rate: 12, report_time: t(h * 60) });
    await req('POST', '/rainfall/report', { point_id: pointIds[0], rainfall: 5, rainfall_1h: 4 + Math.random() * 3, rainfall_24h: 40 + Math.random() * 10, report_time: t(h * 60) });
  }
  // 城东最后一条超警戒
  const r1 = await req('POST', '/water-level/report', { point_id: pointIds[0], water_level: 3.8, flow_rate: 18, report_time: t(0) });
  log('城东河道上报水位(超警戒)', r1);

  // 南湖：超保证水位（紧急告警）
  const r2 = await req('POST', '/water-level/report', { point_id: pointIds[1], water_level: 30.5, flow_rate: 25, report_time: t(0) });
  log('南湖水库上报水位(超保证)', r2);

  // 西郊：正常
  await req('POST', '/water-level/report', { point_id: pointIds[2], water_level: 4.2, flow_rate: 8, report_time: t(0) });

  // 3. 查看告警列表（应有水位告警）
  const alertsR = await req('GET', '/alerts?status=pending');
  log('告警列表', alertsR, 3);
  const alerts = alertsR.data.list;
  if (alerts.length === 0) { console.log('未产生告警，稍后重试...'); await new Promise(r => setTimeout(r, 2000)); const a2 = await req('GET', '/alerts?status=pending'); log('再次查询告警', a2, 3); alerts.push(...(a2.data.list || [])); }

  if (alerts.length > 0) {
    // 4. 告警确认 + 自动生成工单
    const criticalAlert = alerts.find(a => a.alert_level === 'critical') || alerts[0];
    console.log('\n选取告警:', criticalAlert.id, criticalAlert.title);

    const confirmR = await req('PUT', `/alerts/${criticalAlert.id}/confirm`, {
      confirmed_by: '系统管理员',
      remark: '已确认，自动生成运维工单',
      auto_create_work_order: true,
      work_order_assignee: '李娜',
      expected_finish_hours: 2
    });
    log('告警确认并自动生成工单', confirmR, 3);

    // 5. 查看告警详情（含工单信息和时间线）
    const alertDetail = await req('GET', `/alerts/${criticalAlert.id}`);
    log('告警详情(含关联工单和时间线)', alertDetail, 4);

    // 6. 查看工单列表
    const woList = await req('GET', '/work-orders');
    log('工单列表', woList, 3);
    const workOrder = woList.data.list?.[0];

    if (workOrder) {
      // 7. 工单流转：开始处理 → 处理完成 → 验收通过 → 关闭
      await req('POST', `/work-orders/${workOrder.id}/start`, { operator: '李娜', remark: '开始现场检查' });
      await req('POST', `/work-orders/${workOrder.id}/resolve`, { operator: '李娜', site_result: '已加强放流，水位回落至正常范围', actual_finish_at: t(-5) });
      const acceptR = await req('POST', `/work-orders/${workOrder.id}/accept`, { operator: '系统管理员', acceptance_result: 'pass', remark: '验收通过，水位已恢复正常' });
      log('工单验收', acceptR, 3);

      // 8. 工单详情
      const woDetail = await req('GET', `/work-orders/${workOrder.id}`);
      log('工单详情(含操作日志)', woDetail, 4);

      // 9. 工单统计
      const woStats = await req('GET', '/work-orders/statistics');
      log('工单统计', woStats, 3);
    }
  }

  // 10. 再确认一个普通告警并手动单独创建工单
  const alerts2 = (await req('GET', '/alerts')).data.list;
  if (alerts2?.length > 1) {
    const second = alerts2[1];
    await req('PUT', `/alerts/${second.id}/confirm`, { confirmed_by: '系统管理员' });
    const woCreate = await req('POST', '/work-orders', {
      alert_id: second.id,
      point_id: second.point_id,
      work_order_type: second.alert_type === 'water_level' ? 'water_level_check' : 'device_check',
      priority: 'medium',
      title: `[${second.alert_type}] ${second.title}`,
      description: second.content,
      creator: '系统管理员',
      assignee: '张伟',
      expected_finish_at: t(-120) // 故意造一个超时工单
    });
    log('手动创建工单(故意超时)', woCreate, 3);
  }

  // 11. 设备健康趋势：单站点24h和7d
  for (const range of ['24h', '7d']) {
    const trend = await req('GET', `/monitoring-points/${pointIds[0]}/device-health-trend?range=${range}`);
    log(`单站点健康趋势 ${range}`, trend, 3);
  }

  // 12. 所有站点健康趋势
  const allTrend = await req('GET', '/monitoring-points/device-health-trend?sort=online_rate');
  log('所有站点健康趋势(含statistics)', allTrend, 3);

  // 13. 值班看板：检查按类型/行政区/责任片区分组
  const duty = await req('GET', '/business/duty-board');
  log('值班看板(总体)', duty, 2);
  console.log('  grouped_by_type 数量:', duty.data.grouped_by_type?.length);
  console.log('  grouped_by_district 数量:', duty.data.grouped_by_district?.length);
  console.log('  grouped_by_area 数量:', duty.data.grouped_by_area?.length);
  console.log('  行政区分组示例:', JSON.stringify(duty.data.grouped_by_district?.[0], null, 2).slice(0, 800));
  console.log('  责任片区分组示例:', JSON.stringify(duty.data.grouped_by_area?.[0], null, 2).slice(0, 800));

  // 14. 值班群简报
  const briefing = await req('POST', '/business/sms/group-briefing', {});
  log('值班群简报(JSON)', briefing, 3);
  console.log('\n--- 值班群简报(文本) ---');
  console.log(briefing.data.briefing_text);

  // 15. 日报
  const daily = await req('GET', '/business/reports/daily');
  console.log('\n=== 日报 ===');
  console.log('  超时工单数:', daily.data.overdue_work_orders?.length);
  console.log('  工单统计:', JSON.stringify(daily.data.work_order_statistics));
  console.log('  report_text 节选:');
  (daily.data.report_text || '').split('\n').slice(0, 40).forEach(l => console.log('    ' + l));

  // 16. 月报
  const monthly = await req('GET', '/business/reports/monthly');
  console.log('\n=== 月报 ===');
  console.log('  超时工单数:', monthly.data.overdue_work_orders?.length);
  console.log('  工单统计:', JSON.stringify(monthly.data.work_order_statistics));
  console.log('  report_text 节选:');
  (monthly.data.report_text || '').split('\n').slice(0, 50).forEach(l => console.log('    ' + l));

  console.log('\n✅ 全部测试完成');
}

main().catch(e => console.error('测试异常:', e));
