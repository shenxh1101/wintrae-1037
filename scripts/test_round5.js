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

function log(title, data, depth = 3) {
  console.log(`\n========== ${title} ==========`);
  const s = typeof data === 'string' ? data : JSON.stringify(data?.data ?? data, null, depth);
  console.log(s.slice(0, 3000));
}

async function main() {
  console.log('开始测试第五轮功能...\n');

  // ===== 1. 先造点数据 =====
  console.log('--- 准备测试数据 ---');

  let points = [];
  const existing = await req('GET', '/monitoring-points');
  if (existing.data?.list?.length >= 3) {
    points = existing.data.list;
    console.log('已有监测点:', points.length, '个');
  } else {
    const p1 = await req('POST', '/monitoring-points', { code: 'R-001', name: '城东河道', type: 'river', location: '东城区', warning_water_level: 3.5, critical_water_level: 4.2, warning_rainfall: 30, district: '东城区', responsibility_area: '城东片A', person_in_charge: '张伟', contact_phone: '13800000001' });
    const p2 = await req('POST', '/monitoring-points', { code: 'S-002', name: '南湖水库', type: 'reservoir', location: '南城区', warning_water_level: 28, critical_water_level: 30, warning_rainfall: 40, district: '南城区', responsibility_area: '南湖运维片', person_in_charge: '李娜', contact_phone: '13800000002' });
    const p3 = await req('POST', '/monitoring-points', { code: 'P-003', name: '西郊泵站', type: 'pumping_station', location: '西城区', warning_water_level: 5, critical_water_level: 6, warning_rainfall: 35, district: '西城区', responsibility_area: '城西片A', person_in_charge: '王强', contact_phone: '13800000003' });
    points = [p1.data, p2.data, p3.data];
    console.log('创建了 3 个监测点');
  }

  const now = new Date();
  const t = (offsetMin = 0) => new Date(now.getTime() - offsetMin * 60000).toISOString().replace('T', ' ').slice(0, 19);

  // 上报水位
  await req('POST', '/water-level/report', { point_id: points[0].id, water_level: 3.8, flow_rate: 18, report_time: t(0) });
  await req('POST', '/water-level/report', { point_id: points[1].id, water_level: 30.5, flow_rate: 25, report_time: t(0) });
  await req('POST', '/water-level/report', { point_id: points[2].id, water_level: 4.2, flow_rate: 8, report_time: t(0) });

  // 等待告警生成
  await new Promise(r => setTimeout(r, 2000));

  // 确认告警并生成工单 + 流转
  const alertsR = await req('GET', '/alerts?status=pending');
  const alerts = alertsR.data.list;
  console.log('当前待处理告警:', alerts.length, '条');

  if (alerts.length > 0) {
    const criticalAlert = alerts.find(a => a.alert_level === 'critical') || alerts[0];
    console.log('选取告警:', criticalAlert.id);

    // 确认并自动生成工单
    const confirmR = await req('PUT', `/alerts/${criticalAlert.id}/confirm`, {
      confirmed_by: '系统管理员',
      remark: '测试SLA',
      auto_create_work_order: true,
      work_order_assignee: '李娜',
      expected_finish_hours: 2
    });
    console.log('确认告警并生成工单:', confirmR.success);

    // 工单流转：开始 → 处理 → 验收
    const woList = await req('GET', '/work-orders');
    const wo = woList.data.list?.[0];
    if (wo) {
      await req('POST', `/work-orders/${wo.id}/start`, { operator: '李娜', remark: '开始处理' });
      await req('POST', `/work-orders/${wo.id}/resolve`, { operator: '李娜', site_result: '处理完毕', actual_finish_at: t(-5) });
      await req('POST', `/work-orders/${wo.id}/accept`, { operator: '系统管理员', acceptance_result: 'pass', close_alert: true });
      console.log('工单流转完成:', wo.id);
    }

    // 再创建一个普通告警 + 工单（用于更多SLA样本）
    if (alerts.length > 1) {
      const second = alerts[1];
      await req('PUT', `/alerts/${second.id}/confirm`, { confirmed_by: '系统管理员' });
      await req('POST', '/work-orders', {
        alert_id: second.id,
        point_id: second.point_id,
        work_order_type: 'device_check',
        priority: 'medium',
        title: '[测试] ' + second.title,
        description: second.content,
        creator: '系统管理员',
        assignee: '张伟',
        expected_finish_hours: 4
      });
    }
  }

  // ===== 2. SLA 统计测试 =====
  console.log('\n--- 1. 工单SLA考核统计 ---');

  const slaAll = await req('GET', '/work-orders/sla');
  log('SLA总览', slaAll, 3);

  const slaByPoint = await req('GET', '/work-orders/sla?group_by=point');
  log('SLA按站点排名', slaByPoint, 3);

  const slaByAssignee = await req('GET', '/work-orders/sla?group_by=assignee');
  log('SLA按处理人排名', slaByAssignee, 3);

  const slaByArea = await req('GET', '/work-orders/sla?group_by=area');
  log('SLA按责任片区排名', slaByArea, 3);

  // ===== 3. 设备健康预测 =====
  console.log('\n--- 2. 设备健康预测 ---');

  const predSingle = await req('GET', `/monitoring-points/${points[0].id}/health-prediction`);
  log('单站点健康预测', predSingle, 4);

  const highRisk = await req('GET', '/monitoring-points/high-risk-devices');
  log('高风险设备清单（全部）', highRisk, 3);
  console.log('  极高风险:', highRisk.data.statistics.critical, '个');
  console.log('  高风险:', highRisk.data.statistics.high, '个');
  console.log('  中风险:', highRisk.data.statistics.medium, '个');
  console.log('  低风险:', highRisk.data.statistics.low, '个');

  const highRisk2 = await req('GET', '/monitoring-points/high-risk-devices?risk_level=high');
  console.log('  high及以上风险数:', highRisk2.data.list.length);

  // ===== 4. 值班群简报（班次+交接班） =====
  console.log('\n--- 3. 值班群简报（班次 + 交接班）---');

  const briefMorning = await req('POST', '/business/sms/group-briefing', { shift: 'morning', include_handover: true });
  console.log('早班简报(文本):');
  console.log(briefMorning.data.briefing_text.slice(0, 1500));

  const briefNight = await req('POST', '/business/sms/group-briefing', { shift: 'night', include_handover: true });
  console.log('\n晚班简报(文本):');
  console.log(briefNight.data.briefing_text.slice(0, 1500));

  // ===== 5. 演练数据隔离 =====
  console.log('\n--- 4. 演练数据隔离 ---');

  // 生成演练数据
  const drillGen = await req('POST', '/drill/generate', { point_count: 3, days: 2, alert_count: 5 });
  log('生成演练数据', drillGen, 3);

  // 演练数据汇总
  const drillSum = await req('GET', '/drill/summary');
  log('演练数据汇总', drillSum, 3);

  // 正式监测点列表（应不含演练点）
  const formalPoints = await req('GET', '/monitoring-points');
  console.log('\n正式监测点数量（默认不含演练）:', formalPoints.data.list.length);

  // 包含演练的监测点列表
  const allPoints = await req('GET', '/monitoring-points?is_drill=all');
  const drillPointsOnly = await req('GET', '/monitoring-points?is_drill=true');
  console.log('仅演练监测点数量:', drillPointsOnly.data.list.length);

  // 一键清理演练数据
  const drillClean = await req('POST', '/drill/cleanup', { confirm: true });
  log('清理演练数据', drillClean, 4);

  // 再次确认清理
  const drillSum2 = await req('GET', '/drill/summary');
  console.log('  清理后演练监测点数:', drillSum2.data.drill_points_count);
  console.log('  清理后演练告警数:', drillSum2.data.drill_alerts_count);

  // ===== 6. 日报月报SLA =====
  console.log('\n--- 5. 日报月报SLA统计 ---');

  const daily = await req('GET', '/business/reports/daily');
  console.log('日报sla_summary存在:', !!daily.data.sla_summary);
  if (daily.data.sla_summary) {
    console.log('  今日工单总数:', daily.data.sla_summary.total);
    console.log('  已完成:', daily.data.sla_summary.completed);
    console.log('  完成率:', daily.data.sla_summary.completion_rate, '%');
    console.log('  平均响应时长:', daily.data.sla_summary.avg_response_minutes, '分钟');
    console.log('  平均处理时长:', daily.data.sla_summary.avg_handle_minutes, '分钟');
  }
  console.log('  日报处理人排行榜数:', daily.data.sla_ranking_by_assignee?.length || 0);

  const monthly = await req('GET', '/business/reports/monthly');
  console.log('\n月报sla_summary存在:', !!monthly.data.sla_summary);
  if (monthly.data.sla_summary) {
    console.log('  本月工单总数:', monthly.data.sla_summary.total);
    console.log('  完成率:', monthly.data.sla_summary.completion_rate, '%');
    console.log('  超时率:', monthly.data.sla_summary.overdue_rate, '%');
  }
  console.log('  月报站点排行榜数:', monthly.data.sla_ranking_by_point?.length || 0);
  console.log('  月报处理人排行榜数:', monthly.data.sla_ranking_by_assignee?.length || 0);

  console.log('\n✅ 第五轮全部测试完成！');
}

main().catch(e => console.error('测试异常:', e.message, e.stack));
