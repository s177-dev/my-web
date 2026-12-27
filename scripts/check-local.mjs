import { DatabaseSync } from 'node:sqlite';

const base = process.env.CHECK_BASE_URL || 'http://127.0.0.1:32100';

if (process.argv.includes('--reset-collection-flag')) {
  const db = new DatabaseSync(new URL('../data/app.db', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
  db.prepare('DELETE FROM meta_kv WHERE key = ?').run('last_full_collection_date');
  db.close();
  console.log('已重置 last_full_collection_date 标记');
}

for (const p of ['/api/health', '/', '/api/status', '/api/overview']) {
  const r = await fetch(base + p, { signal: AbortSignal.timeout(5000) });
  const t = await r.text();
  console.log('GET', p, '-> HTTP', r.status, p === '/' ? t.replace(/\s+/g, ' ').slice(0, 200) : t.slice(0, 480));
}

const st = await (await fetch(base + '/api/status')).json();
if (!st.progress.running && process.argv.includes('--ensure-collect')) {
  console.log('当前未在采集，触发首轮完整均衡档采集...');
  const res = await fetch(base + '/api/collect', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  });
  console.log('POST /api/collect -> HTTP', res.status, await res.text());
} else {
  console.log('当前采集状态 running =', st.progress.running, '| trigger =', st.progress.trigger, '| stage =', st.progress.stage);
}
