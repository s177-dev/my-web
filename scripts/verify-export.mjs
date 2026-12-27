// 验证方案1导出工具链（导出到临时目录，验证完自动清理，不污染项目）
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execSync } from 'node:child_process';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gsr-export-'));
try {
  console.log('临时导出目录:', tmp);
  execSync(`pnpm.cmd exec tsx -e "import { getDatabase } from './src/db/database'; import { exportStaticJsonData } from './src/core/staticExporter'; import { exportDailySnapshotShard } from './src/core/snapshotShards'; const db = getDatabase(); const t0 = Date.now(); const shard = exportDailySnapshotShard(db, process.argv[1]); const out = exportStaticJsonData(db, process.argv[2]); console.log('SHARD', JSON.stringify(shard), 'STATIC', JSON.stringify(out), 'elapsedMs', Date.now() - t0); db.close();" "${tmp}" "${path.join(tmp, 'public-data')}"`, { stdio: 'inherit' });

  // 校验 manifest 与某个领域 board JSON 可正常解析
  const manifest = JSON.parse(fs.readFileSync(path.join(tmp, 'public-data', 'manifest.json'), 'utf8'));
  console.log('manifest overview totalRepos =', manifest.overview.totalRepos);
  const aiBoard = JSON.parse(fs.readFileSync(path.join(tmp, 'public-data', 'boards', 'ai.json'), 'utf8'));
  console.log('ai.json keys =', Object.keys(aiBoard).join(','), '| stars items =', aiBoard.stars.items.length, '| day items =', aiBoard.day.items.length);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('临时目录已清理');
}
