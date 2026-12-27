import fs from 'node:fs';
import path from 'node:path';
import type { AppDatabase } from '../db/database';
import { PROJECT_ROOT } from './config';

export const SNAPSHOTS_DIR = path.join(PROJECT_ROOT, 'snapshots');

interface ShardFile {
  v: 1;
  date: string;
  items: [number, number, number][]; // [repoId, stars, forks]
}

/**
 * 导出某一天的快照为轻量 JSON 分片文件 snapshots/YYYY-MM-DD.json。
 * 历史分片不可变，云端每天只新增/更新当天一个小文本文件，避免二进制 SQLite 撑爆 Git 仓库。
 */
export function exportDailySnapshotShard(
  db: AppDatabase,
  outDir: string = SNAPSHOTS_DIR,
  dateStr?: string,
): { filePath: string; date: string; count: number } {
  const date = dateStr || db.getLatestSnapshotDate();
  if (!date) throw new Error('数据库中没有可导出的快照数据');
  const rows = db.db.prepare('SELECT repo_id, stars, forks FROM snapshots WHERE snapshot_date = ? ORDER BY repo_id').all(date) as {
    repo_id: number;
    stars: number;
    forks: number;
  }[];
  const items: [number, number, number][] = rows.map((r) => [r.repo_id, r.stars, r.forks]);
  fs.mkdirSync(outDir, { recursive: true });
  const filePath = path.join(outDir, `${date}.json`);
  const payload: ShardFile = { v: 1, date, items };
  fs.writeFileSync(filePath, JSON.stringify(payload), 'utf8');
  return { filePath, date, count: items.length };
}

/**
 * 将 snapshots/ 目录下所有历史快照分片导入 SQLite 的 snapshots 表（幂等 UPSERT）。
 * 适用于 GitHub Actions 全新 runner 恢复历史基准，也适用于本地导入云端已抓好的快照。
 */
export function importSnapshotShards(
  db: AppDatabase,
  dir: string = SNAPSHOTS_DIR,
): { importedFiles: number; importedRows: number } {
  if (!fs.existsSync(dir)) return { importedFiles: 0, importedRows: 0 };
  const files = fs
    .readdirSync(dir)
    .filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f))
    .sort();

  const stmt = db.db.prepare(`
    INSERT INTO snapshots (repo_id, snapshot_date, stars, forks, recorded_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(repo_id, snapshot_date) DO UPDATE SET
      stars = excluded.stars,
      forks = excluded.forks
  `);

  let importedRows = 0;
  const recordedAt = new Date().toISOString();

  db.transaction(() => {
    for (const f of files) {
      const raw = fs.readFileSync(path.join(dir, f), 'utf8');
      const parsed = JSON.parse(raw) as ShardFile;
      if (!parsed || !parsed.date || !Array.isArray(parsed.items)) continue;
      for (const row of parsed.items) {
        if (!Array.isArray(row) || row.length < 2) continue;
        stmt.run(Number(row[0]), parsed.date, Number(row[1]), Number(row[2] || 0), recordedAt);
        importedRows += 1;
      }
    }
  });

  return { importedFiles: files.length, importedRows };
}
