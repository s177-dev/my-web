import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { RepoRecord } from '../shared/types';
import { DATA_DIR, DB_PATH } from '../core/config';

export interface RepoUpsertInput {
  repo: Omit<RepoRecord, 'stars' | 'forks' | 'lastSeenAt'> & { stars: number; forks: number };
  snapshotDate: string; // YYYY-MM-DD
  recordedAt: string; // ISO string
}

export interface CollectionRunRow {
  id: number;
  startedAt: string;
  finishedAt: string | null;
  snapshotDate: string;
  triggerType: string;
  status: string;
  stats: Record<string, unknown>;
  message: string;
}

function rowToRepo(row: Record<string, unknown>): RepoRecord {
  return {
    id: Number(row.id),
    owner: String(row.owner),
    name: String(row.name),
    fullName: String(row.full_name),
    htmlUrl: String(row.html_url),
    description: String(row.description || ''),
    summaryZh: row.summary_zh ? String(row.summary_zh) : null,
    language: row.language ? String(row.language) : null,
    topics: safeJsonArray(row.topics_json as string),
    stars: Number(row.stars),
    forks: Number(row.forks),
    createdAt: String(row.created_at),
    pushedAt: String(row.pushed_at),
    updatedAt: String(row.updated_at),
    defaultBranch: String(row.default_branch || 'main'),
    archived: Boolean(row.archived),
    fork: Boolean(row.fork),
    ownerAvatar: String(row.owner_avatar || ''),
    domains: safeJsonArray(row.domains_json as string),
    isResource: Boolean(row.is_resource),
    matchedInRisingPool: Boolean(row.in_rising_pool),
    lastSeenAt: String(row.last_seen_at || ''),
  };
}

function safeJsonArray(text: string | null | undefined): string[] {
  if (!text) return [];
  try {
    const parsed = JSON.parse(text);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

export class AppDatabase {
  public readonly db: DatabaseSync;

  constructor(dbPath: string = DB_PATH) {
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA synchronous = NORMAL;');
    this.migrate();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS repos (
        id INTEGER PRIMARY KEY,
        owner TEXT NOT NULL,
        name TEXT NOT NULL,
        full_name TEXT NOT NULL UNIQUE,
        html_url TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        summary_zh TEXT,
        summary_hash TEXT,
        language TEXT,
        topics_json TEXT NOT NULL DEFAULT '[]',
        stars INTEGER NOT NULL DEFAULT 0,
        forks INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        pushed_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        default_branch TEXT NOT NULL DEFAULT 'main',
        archived INTEGER NOT NULL DEFAULT 0,
        fork INTEGER NOT NULL DEFAULT 0,
        owner_avatar TEXT NOT NULL DEFAULT '',
        domains_json TEXT NOT NULL DEFAULT '[]',
        is_resource INTEGER NOT NULL DEFAULT 0,
        in_rising_pool INTEGER NOT NULL DEFAULT 0,
        last_seen_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_repos_stars ON repos(stars DESC);

      CREATE TABLE IF NOT EXISTS snapshots (
        repo_id INTEGER NOT NULL,
        snapshot_date TEXT NOT NULL,
        stars INTEGER NOT NULL,
        forks INTEGER NOT NULL DEFAULT 0,
        recorded_at TEXT NOT NULL,
        PRIMARY KEY (repo_id, snapshot_date)
      );
      CREATE INDEX IF NOT EXISTS idx_snapshots_date_stars ON snapshots(snapshot_date, stars DESC);
      CREATE INDEX IF NOT EXISTS idx_snapshots_repo_date ON snapshots(repo_id, snapshot_date DESC);

      CREATE TABLE IF NOT EXISTS bookmarks (
        repo_id INTEGER PRIMARY KEY,
        note TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS meta_kv (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS readme_cache (
        repo_id INTEGER PRIMARY KEY,
        markdown TEXT NOT NULL,
        source_url TEXT NOT NULL,
        cached_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS collection_runs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        started_at TEXT NOT NULL,
        finished_at TEXT,
        snapshot_date TEXT NOT NULL,
        trigger_type TEXT NOT NULL,
        status TEXT NOT NULL,
        stats_json TEXT NOT NULL DEFAULT '{}',
        message TEXT NOT NULL DEFAULT ''
      );
    `);
  }

  close(): void {
    try {
      this.db.close();
    } catch {
      // ignore
    }
  }

  transaction<T>(fn: () => T): T {
    this.db.exec('BEGIN');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  /** 批量 UPSERT 仓库元数据及指定日期快照（事务原子提交） */
  upsertReposWithSnapshots(inputs: RepoUpsertInput[], risingRepoIds?: Set<number>): number {
    if (inputs.length === 0) return 0;
    const stmt = this.db.prepare(`
      INSERT INTO repos (
        id, owner, name, full_name, html_url, description, language, topics_json,
        stars, forks, created_at, pushed_at, updated_at, default_branch, archived, fork,
        owner_avatar, domains_json, is_resource, in_rising_pool, last_seen_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        owner = excluded.owner,
        name = excluded.name,
        full_name = excluded.full_name,
        html_url = excluded.html_url,
        description = excluded.description,
        language = excluded.language,
        topics_json = excluded.topics_json,
        stars = excluded.stars,
        forks = excluded.forks,
        pushed_at = excluded.pushed_at,
        updated_at = excluded.updated_at,
        default_branch = excluded.default_branch,
        archived = excluded.archived,
        fork = excluded.fork,
        owner_avatar = excluded.owner_avatar,
        domains_json = excluded.domains_json,
        is_resource = excluded.is_resource,
        in_rising_pool = CASE WHEN repos.in_rising_pool = 1 OR excluded.in_rising_pool = 1 THEN 1 ELSE 0 END,
        last_seen_at = excluded.last_seen_at
    `);
    const snapStmt = this.db.prepare(`
      INSERT INTO snapshots (repo_id, snapshot_date, stars, forks, recorded_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(repo_id, snapshot_date) DO UPDATE SET
        stars = excluded.stars,
        forks = excluded.forks,
        recorded_at = excluded.recorded_at
    `);

    return this.transaction(() => {
      let count = 0;
      for (const { repo, snapshotDate, recordedAt } of inputs) {
        const inRising = risingRepoIds?.has(repo.id) ? 1 : (repo.matchedInRisingPool ? 1 : 0);
        stmt.run(
          repo.id,
          repo.owner,
          repo.name,
          repo.fullName,
          repo.htmlUrl,
          repo.description,
          repo.language,
          JSON.stringify(repo.topics || []),
          repo.stars,
          repo.forks,
          repo.createdAt,
          repo.pushedAt,
          repo.updatedAt,
          repo.defaultBranch,
          repo.archived ? 1 : 0,
          repo.fork ? 1 : 0,
          repo.ownerAvatar,
          JSON.stringify(repo.domains || []),
          repo.isResource ? 1 : 0,
          inRising,
          recordedAt,
        );
        snapStmt.run(repo.id, snapshotDate, repo.stars, repo.forks, recordedAt);
        count += 1;
      }
      return count;
    });
  }

  getAllRepos(): RepoRecord[] {
    const rows = this.db.prepare('SELECT * FROM repos').all() as Record<string, unknown>[];
    return rows.map(rowToRepo);
  }

  getReposByIds(ids: number[]): RepoRecord[] {
    if (ids.length === 0) return [];
    const stmt = this.db.prepare('SELECT * FROM repos WHERE id = ?');
    const result: RepoRecord[] = [];
    for (const id of ids) {
      const row = stmt.get(id) as Record<string, unknown> | undefined;
      if (row) result.push(rowToRepo(row));
    }
    return result;
  }

  getRepoById(id: number): RepoRecord | null {
    const row = this.db.prepare('SELECT * FROM repos WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    return row ? rowToRepo(row) : null;
  }

  getUnbookmarkedRepoIdsExcluding(ids: Set<number>): number[] {
    const bookmarked = new Set(this.getBookmarkRepoIds());
    return Array.from(ids).filter((id) => !bookmarked.has(id));
  }

  updateRepoStars(repoId: number, stars: number, forks: number, snapshotDate: string, recordedAt: string, pushedAt?: string): void {
    this.db.prepare(`
      UPDATE repos SET stars = ?, forks = ?, updated_at = ?, last_seen_at = ?${pushedAt ? ', pushed_at = ?' : ''} WHERE id = ?
    `).run(...(pushedAt ? [stars, forks, recordedAt, recordedAt, pushedAt, repoId] : [stars, forks, recordedAt, recordedAt, repoId]));
    this.db.prepare(`
      INSERT INTO snapshots (repo_id, snapshot_date, stars, forks, recorded_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(repo_id, snapshot_date) DO UPDATE SET stars = excluded.stars, forks = excluded.forks, recorded_at = excluded.recorded_at
    `).run(repoId, snapshotDate, stars, forks, recordedAt);
  }

  /** 重新根据规则对所有已入库仓库打领域标签与资源标记（改领域规则后秒级生效） */
  reclassifyAll(classify: (repo: RepoRecord) => { domains: string[]; isResource: boolean }): number {
    const repos = this.getAllRepos();
    const stmt = this.db.prepare('UPDATE repos SET domains_json = ?, is_resource = ? WHERE id = ?');
    this.transaction(() => {
      for (const r of repos) {
        const res = classify(r);
        stmt.run(JSON.stringify(res.domains), res.isResource ? 1 : 0, r.id);
      }
    });
    return repos.length;
  }

  getSnapshotDates(): string[] {
    const rows = this.db.prepare('SELECT DISTINCT snapshot_date FROM snapshots ORDER BY snapshot_date DESC').all() as { snapshot_date: string }[];
    return rows.map((r) => r.snapshot_date);
  }

  getLatestSnapshotDate(): string | null {
    const row = this.db.prepare('SELECT MAX(snapshot_date) AS d FROM snapshots').get() as { d: string | null } | undefined;
    return row?.d || null;
  }

  getEarliestSnapshotDate(): string | null {
    const row = this.db.prepare('SELECT MIN(snapshot_date) AS d FROM snapshots').get() as { d: string | null } | undefined;
    return row?.d || null;
  }

  /** 获取某天的 star 映射 */
  getStarsMapForDate(date: string): Map<number, number> {
    const rows = this.db.prepare('SELECT repo_id, stars FROM snapshots WHERE snapshot_date = ?').all(date) as { repo_id: number; stars: number }[];
    const map = new Map<number, number>();
    for (const r of rows) map.set(r.repo_id, r.stars);
    return map;
  }

  /**
   * 批量获取仓库在 <= upToDate 的最近 limit 个快照点（按时间升序返回，供走势图使用）
   */
  getSparklinesBatch(repoIds: number[], upToDate: string, limit = 14): Map<number, { date: string; stars: number }[]> {
    const result = new Map<number, { date: string; stars: number }[]>();
    if (repoIds.length === 0) return result;
    const stmt = this.db.prepare(
      'SELECT snapshot_date, stars FROM snapshots WHERE repo_id = ? AND snapshot_date <= ? ORDER BY snapshot_date DESC LIMIT ?',
    );
    for (const id of repoIds) {
      const rows = stmt.all(id, upToDate, limit) as { snapshot_date: string; stars: number }[];
      result.set(
        id,
        rows.reverse().map((r) => ({ date: r.snapshot_date, stars: r.stars })),
      );
    }
    return result;
  }

  getLastCollectedAt(): string | null {
    const row = this.db.prepare("SELECT value FROM meta_kv WHERE key = 'last_collected_at'").get() as { value: string } | undefined;
    return row?.value || null;
  }

  setMeta(key: string, value: string): void {
    this.db.prepare('INSERT INTO meta_kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
  }

  getMeta(key: string): string | null {
    const row = this.db.prepare('SELECT value FROM meta_kv WHERE key = ?').get(key) as { value: string } | undefined;
    return row?.value || null;
  }

  // ---------------- 收藏夹 ----------------

  getBookmarkRepoIds(): number[] {
    const rows = this.db.prepare('SELECT repo_id FROM bookmarks').all() as { repo_id: number }[];
    return rows.map((r) => r.repo_id);
  }

  getBookmarkSet(): Set<number> {
    return new Set(this.getBookmarkRepoIds());
  }

  isBookmarked(repoId: number): boolean {
    return Boolean(this.db.prepare('SELECT 1 AS x FROM bookmarks WHERE repo_id = ?').get(repoId));
  }

  addBookmark(repoId: number, note = ''): void {
    this.db.prepare('INSERT INTO bookmarks (repo_id, note, created_at) VALUES (?, ?, ?) ON CONFLICT(repo_id) DO UPDATE SET note = excluded.note').run(
      repoId,
      note,
      new Date().toISOString(),
    );
  }

  updateBookmarkNote(repoId: number, note: string): void {
    this.db.prepare('UPDATE bookmarks SET note = ? WHERE repo_id = ?').run(note, repoId);
  }

  removeBookmark(repoId: number): void {
    this.db.prepare('DELETE FROM bookmarks WHERE repo_id = ?').run(repoId);
  }

  getBookmarksRaw(): { repoId: number; note: string; createdAt: string }[] {
    const rows = this.db.prepare('SELECT repo_id, note, created_at FROM bookmarks ORDER BY created_at DESC').all() as {
      repo_id: number;
      note: string;
      created_at: string;
    }[];
    return rows.map((r) => ({ repoId: r.repo_id, note: r.note, createdAt: r.created_at }));
  }

  // ---------------- AI 简介缓存 ----------------

  findReposNeedingSummary(candidateIds: number[]): RepoRecord[] {
    const result: RepoRecord[] = [];
    const stmt = this.db.prepare('SELECT * FROM repos WHERE id = ?');
    for (const id of candidateIds) {
      const row = stmt.get(id) as Record<string, unknown> | undefined;
      if (!row) continue;
      const repo = rowToRepo(row);
      const expectedHash = makeSummaryHash(repo);
      if (!repo.summaryZh || row.summary_hash !== expectedHash) {
        result.push(repo);
      }
    }
    return result;
  }

  saveRepoSummary(repoId: number, summaryZh: string): void {
    const row = this.db.prepare('SELECT * FROM repos WHERE id = ?').get(repoId) as Record<string, unknown> | undefined;
    if (!row) return;
    const hash = makeSummaryHash(rowToRepo(row));
    this.db.prepare('UPDATE repos SET summary_zh = ?, summary_hash = ? WHERE id = ?').run(summaryZh, hash, repoId);
  }

  // ---------------- README 缓存 ----------------

  getCachedReadme(repoId: number, maxAgeMs = 24 * 3600 * 1000): { markdown: string; sourceUrl: string; cachedAt: string } | null {
    const row = this.db.prepare('SELECT * FROM readme_cache WHERE repo_id = ?').get(repoId) as
      | { markdown: string; source_url: string; cached_at: string }
      | undefined;
    if (!row) return null;
    if (Date.now() - new Date(row.cached_at).getTime() > maxAgeMs) return null;
    return { markdown: row.markdown, sourceUrl: row.source_url, cachedAt: row.cached_at };
  }

  saveReadmeCache(repoId: number, markdown: string, sourceUrl: string): string {
    const cachedAt = new Date().toISOString();
    this.db.prepare(`
      INSERT INTO readme_cache (repo_id, markdown, source_url, cached_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(repo_id) DO UPDATE SET markdown = excluded.markdown, source_url = excluded.source_url, cached_at = excluded.cached_at
    `).run(repoId, markdown, sourceUrl, cachedAt);
    return cachedAt;
  }

  // ---------------- 采集运行记录 ----------------

  startCollectionRun(triggerType: string, snapshotDate: string, startedAt: string): number {
    const info = this.db
      .prepare("INSERT INTO collection_runs (started_at, snapshot_date, trigger_type, status) VALUES (?, ?, ?, 'running')")
      .run(startedAt, snapshotDate, triggerType);
    return Number(info.lastInsertRowid);
  }

  finishCollectionRun(id: number, status: 'success' | 'partial' | 'failed', stats: Record<string, unknown>, message: string): void {
    this.db.prepare('UPDATE collection_runs SET finished_at = ?, status = ?, stats_json = ?, message = ? WHERE id = ?').run(
      new Date().toISOString(),
      status,
      JSON.stringify(stats),
      message,
      id,
    );
  }

  getRecentCollectionRuns(limit = 10): CollectionRunRow[] {
    const rows = this.db.prepare('SELECT * FROM collection_runs ORDER BY id DESC LIMIT ?').all(limit) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: Number(r.id),
      startedAt: String(r.started_at),
      finishedAt: r.finished_at ? String(r.finished_at) : null,
      snapshotDate: String(r.snapshot_date),
      triggerType: String(r.trigger_type),
      status: String(r.status),
      stats: (() => {
        try {
          return JSON.parse(String(r.stats_json || '{}'));
        } catch {
          return {};
        }
      })(),
      message: String(r.message || ''),
    }));
  }
}

export function makeSummaryHash(repo: Pick<RepoRecord, 'description' | 'topics'>): string {
  const raw = `${repo.description}||${(repo.topics || []).slice().sort().join(',')}`;
  // 轻量字符串 hash（非加密用途）
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
}

let singletonDb: AppDatabase | null = null;

export function getDatabase(): AppDatabase {
  if (!singletonDb) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    singletonDb = new AppDatabase(DB_PATH);
  }
  return singletonDb;
}
