import { getDatabase } from '../src/db/database';
import { GithubClient } from '../src/core/githubClient';
import { CollectionManager } from '../src/core/collector';
import { settingsManager } from '../src/core/settings';
import { AiSummaryService } from '../src/core/aiSummary';
import { exportStaticJsonData } from '../src/core/staticExporter';
import { exportDailySnapshotShard } from '../src/core/snapshotShards';
import path from 'node:path';
import { PROJECT_ROOT } from '../src/core/config';

function parseArgs() {
  const args = process.argv.slice(2);
  let maxPagesOverride: number | undefined;
  let profileOverride: string | undefined;
  let exportStatic = false;
  let skipAi = false;

  for (const arg of args) {
    if (arg === '--export-static') exportStatic = true;
    else if (arg === '--skip-ai') skipAi = true;
    else if (arg.startsWith('--max-pages=')) maxPagesOverride = Number(arg.split('=')[1]);
    else if (arg.startsWith('--profile=')) profileOverride = arg.split('=')[1];
  }
  return { maxPagesOverride, profileOverride, exportStatic, skipAi };
}

async function main() {
  const { maxPagesOverride, profileOverride, exportStatic, skipAi } = parseArgs();
  const db = getDatabase();
  const settings = settingsManager;
  const client = new GithubClient({
    getToken: () => settings.getEffectiveGithubToken(),
    onRateLimitNotice: (msg) => console.log(`[限流提示] ${msg}`),
  });
  const aiService = new AiSummaryService(db, settings);

  const manager = new CollectionManager({
    db,
    client,
    settings,
    aiService,
    onProgress: (p) => {
      process.stdout.write(`\r[${String(p.percent).padStart(3)}%] ${p.stage} | 已聚合 ${p.fetchedRepos} 个项目   `);
    },
  });

  console.log('=== GitHub Star 榜单独立采集脚本（可用于本地手动执行或 GitHub Actions）===');
  const started = Date.now();
  const result = await manager.run({
    trigger: 'cli',
    force: true,
    maxPagesOverride,
    profileOverride,
    skipAi,
  });
  process.stdout.write('\n');
  console.log(result.summary);

  if (result.success && exportStatic) {
    const shard = exportDailySnapshotShard(db);
    console.log(`今日快照分片导出成功：${shard.date} 共 ${shard.count} 条 -> ${shard.filePath}`);
    const out = path.join(PROJECT_ROOT, 'public', 'data');
    const exp = exportStaticJsonData(db, out);
    console.log(`静态 JSON 导出完成：共生成 ${exp.files} 个文件 -> ${out}`);
  }

  if (!skipAi) {
    // CLI 模式下若配置了 LLM，等待本次自动简介跑完再退出，避免进程退出打断请求
    if (aiService.getStatus().running) {
      console.log('正在等待后台 AI 中文简介生成收尾…');
      while (aiService.getStatus().running) {
        await new Promise((r) => setTimeout(r, 1000));
      }
      const st = aiService.getStatus();
      console.log(`AI 简介完成：成功 ${st.done} 个，失败 ${st.failed} 个。`);
    }
  }

  console.log(`全部结束，总耗时 ${Math.round((Date.now() - started) / 1000)} 秒。`);
  db.close();
  process.exit(result.success ? 0 : 1);
}

main().catch((err) => {
  console.error('\n[collect] 执行失败:', err);
  process.exit(1);
});
