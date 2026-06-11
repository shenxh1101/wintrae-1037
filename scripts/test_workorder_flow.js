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

function log(title, data, depth = 4) {
  console.log(`\n========== ${title} ==========`);
  const d = data?.data ?? data ?? '';
  const s = typeof d === 'string' ? d : JSON.stringify(d, null, depth);
  console.log((s || '').slice(0, 4000));
}

async function main() {
  // 先获取所有告警
  const alertsR = await req('GET', '/alerts');
  console.log('告警总数:', alertsR.data.total);
  const pending = alertsR.data.list.filter(a => a.status === 'pending');
  console.log('待确认告警:', pending.length);

  if (pending.length === 0) { console.log('无待确认告警'); return; }

  // 取第一个待确认告警，自动生成工单
  const alert = pending[0];
  log('选取待确认告警', alert, 2);

  const confirmR = await req('PUT', `/alerts/${alert.id}/confirm`, {
    confirmed_by: '系统管理员',
    remark: '确认告警并自动生成工单',
    auto_create_work_order: true,
    work_order_assignee: '李娜',
    expected_finish_hours: 2
  });
  log('告警确认(自动生成工单)', confirmR, 4);

  // 查看告警详情（关联工单）
  const alertDetail = await req('GET', `/alerts/${alert.id}`);
  log('告警详情(含关联工单和时间线)', alertDetail, 5);

  // 查看工单
  const woList = await req('GET', '/work-orders');
  console.log('\n工单总数:', woList.data.total);
  const wo = woList.data.list[0];
  log('最新工单', wo, 3);

  if (wo && wo.status === 'assigned') {
    const woId = wo.id;
    log('工单状态流转开始，工单ID: ' + woId);

    // start
    const r1 = await req('POST', `/work-orders/${woId}/start`, { operator: '李娜', remark: '到达现场开始处理' });
    log('开始处理', r1, 2);

    // resolve
    const r2 = await req('POST', `/work-orders/${woId}/resolve`, { operator: '李娜', site_result: '现场处理完毕，已开启闸门放水，水位回落至27.5米，低于警戒水位', remark: '预计4小时内完全恢复正常' });
    log('处理完成', r2, 2);

    // accept - 验收通过并关闭告警
    const r3 = await req('POST', `/work-orders/${woId}/accept`, { operator: '系统管理员', acceptance_result: 'pass', remark: '确认水位已恢复正常，同意验收', close_alert: true });
    log('验收通过(并自动关闭告警)', r3, 3);

    // 再看详情
    const detail = await req('GET', `/work-orders/${woId}`);
    log('工单详情(含操作日志)', detail, 5);

    // 再看告警状态
    const alertFinal = await req('GET', `/alerts/${alert.id}`);
    console.log('\n告警最终状态:', alertFinal.data.status);
    console.log('告警 work_order_id:', alertFinal.data.work_order_id);
  }

  // 工单统计
  const stats = await req('GET', '/work-orders/statistics');
  log('工单统计', stats, 3);

  console.log('\n✅ 工单流转测试完成');
}

main().catch(e => console.error(e));
