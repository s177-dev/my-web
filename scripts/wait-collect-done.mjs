// 同步等待本地服务的一轮后台采集跑完（用于交付前端到端验证）
const base = process.env.CHECK_BASE_URL || 'http://127.0.0.1:32100';
const timeoutMs = Number(process.env.WAIT_TIMEOUT_MS || 12 * 60 * 1000);
const started = Date.now();

while (Date.now() - started < timeoutMs) {
  try {
    const r = await fetch(base + '/api/status', { signal: AbortSignal.timeout(8000) });
    const st = await r.json();
    const p = st.progress;
    process.stdout.write(`\r[${new Date().toLocaleTimeString('zh-CN', { hour12: false })}] running=${p.running} | ${p.percent}% | ${p.stage} | 已拉取 ${p.fetchedRepos}   `);
    if (!p.running) {
      process.stdout.write('\n');
      console.log('=== 采集已结束 ===');
      console.log('摘要:', p.summary);
      console.log('结束时间:', p.finishedAt);
      console.log('警告/错误条数:', p.errors.length);
      if (p.errors.length) console.log('最近警告:', p.errors.slice(-5));
      process.exit(0);
    }
  } catch (e) {
    console.log('状态查询异常（继续重试）:', e.message);
  }
  await new Promise((r) => setTimeout(r, 5000));
}

console.log('\n等待超时，采集仍在后台运行中');
process.exit(2);
