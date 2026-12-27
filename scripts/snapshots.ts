import { getDatabase } from '../src/db/database';
import { exportDailySnapshotShard, importSnapshotShards } from '../src/core/snapshotShards';

function main() {
  const cmd = process.argv[2] || 'import';
  const db = getDatabase();
  try {
    if (cmd === 'export') {
      const res = exportDailySnapshotShard(db);
      console.log(`快照分片导出成功：${res.date} 共 ${res.count} 条记录 -> ${res.filePath}`);
    } else if (cmd === 'import') {
      const res = importSnapshotShards(db);
      console.log(`快照分片导入完成：共读取 ${res.importedFiles} 个分片文件，写入/更新 ${res.importedRows} 条历史快照记录。`);
    } else {
      console.error('用法: pnpm run snapshots:import 或 pnpm run snapshots:export');
      process.exitCode = 1;
    }
  } finally {
    db.close();
  }
}

main();
