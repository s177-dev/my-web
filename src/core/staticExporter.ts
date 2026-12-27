import fs from 'node:fs';
import path from 'node:path';
import type {
  BoardKind,
  BoardResponse,
  GrowthPeriod,
  OverviewResponse,
  ScopeKey,
} from '../shared/types';
import type { AppDatabase } from '../db/database';
import { computeBoard } from './rankings';
import { loadDomainsConfig, PROJECT_ROOT } from './config';

export interface BoardQueryExecutorDeps {
  db: AppDatabase;
  loadConfig?: () => ReturnType<typeof loadDomainsConfig>;
}

export interface ExecuteBoardQueryInput {
  scope: ScopeKey;
  kind: BoardKind;
  period: GrowthPeriod;
  date?: string | null;
  limit?: number;
  includeResource?: boolean;
  language?: string | null;
  sortByDailyAvg?: boolean;
}

/**
 * 统一的榜单查询执行器：HTTP API 与静态导出器共用同一份计算逻辑。
 */
export function executeBoardQuery(deps: BoardQueryExecutorDeps, query: ExecuteBoardQueryInput): BoardResponse {
  const config = (deps.loadConfig || loadDomainsConfig)();
  const db = deps.db;
  const enabledDomainIds = new Set(config.domains.filter((d) => d.enabled).map((d) => d.id));
  const snapshotDatesAsc = [...db.getSnapshotDates()].sort();
  const latestSnapshotDate = snapshotDatesAsc.length > 0 ? snapshotDatesAsc[snapshotDatesAsc.length - 1] : null;
  const earliestSnapshotDate = snapshotDatesAsc.length > 0 ? snapshotDatesAsc[0] : null;

  const starsMapCache = new Map<string, Map<number, number>>();
  const getStarsForDate = (date: string) => {
    let m = starsMapCache.get(date);
    if (!m) {
      m = db.getStarsMapForDate(date);
      starsMapCache.set(date, m);
    }
    return m;
  };

  // 为避免每行都查一次 sparkline SQL，先收集候选后再批量取，这里用带缓存的回调延迟获取
  const sparkCache = new Map<number, { date: string; stars: number }[]>();
  let activeUpToDate = query.date || latestSnapshotDate || '';
  const getSparkline = (repoId: number, upToDate: string) => {
    if (upToDate !== activeUpToDate) {
      sparkCache.clear();
      activeUpToDate = upToDate;
    }
    const cached = sparkCache.get(repoId);
    if (cached) return cached;
    const points = db.getSparklinesBatch([repoId], upToDate, 14).get(repoId) || [];
    sparkCache.set(repoId, points);
    return points;
  };

  const scope = query.scope || 'all';
  const safeScope = scope !== 'all' && !enabledDomainIds.has(scope) ? 'all' : scope;

  const res = computeBoard({
    repos: db.getAllRepos(),
    scope: safeScope,
    kind: query.kind === 'growth' ? 'growth' : 'stars',
    period: query.period || 'day',
    targetDate: query.date || null,
    limit: query.limit || 50,
    includeResource: Boolean(query.includeResource),
    language: query.language && query.language !== 'all' ? query.language : null,
    sortByDailyAvg: Boolean(query.sortByDailyAvg),
    enabledDomainIds,
    globalRules: config.globalRules,
    bookmarkIds: db.getBookmarkSet(),
    snapshotDatesAsc,
    latestSnapshotDate,
    earliestSnapshotDate,
    lastCollectedAt: db.getLastCollectedAt(),
    getStarsForDate,
    getSparkline,
  });

  // 批量预取 sparkline 优化：重新对最终 Top items 批量拉一次保证效率与准确
  if (res.items.length > 0 && res.meta.actualDate) {
    const sparkMap = db.getSparklinesBatch(
      res.items.map((i) => i.repo.id),
      res.meta.actualDate,
      14,
    );
    for (const item of res.items) {
      item.sparkline = sparkMap.get(item.repo.id) || [];
    }
  }

  return res;
}

export function buildOverview(db: AppDatabase, loadCfg = loadDomainsConfig): OverviewResponse {
  const config = loadCfg();
  const allRepos = db.getAllRepos();
  const enabledDomainIds = new Set(config.domains.filter((d) => d.enabled).map((d) => d.id));
  const countByDomain = new Map<string, number>();
  const countedGlobal = new Set<number>();

  for (const r of allRepos) {
    if (r.isResource || (config.globalRules.excludeForks && r.fork) || (config.globalRules.excludeArchived && r.archived)) continue;
    for (const did of r.domains) {
      if (enabledDomainIds.has(did)) {
        countByDomain.set(did, (countByDomain.get(did) || 0) + 1);
      }
    }
    if (r.domains.some((d) => enabledDomainIds.has(d))) countedGlobal.add(r.id);
  }

  const domains = config.domains.map((d) => ({
    id: d.id,
    name: d.name,
    icon: d.icon,
    enabled: d.enabled,
    repoCount: d.enabled ? countByDomain.get(d.id) || 0 : 0,
  }));

  return {
    domains,
    latestSnapshotDate: db.getLatestSnapshotDate(),
    earliestSnapshotDate: db.getEarliestSnapshotDate(),
    availableDates: db.getSnapshotDates(),
    totalRepos: countedGlobal.size,
    lastCollectedAt: db.getLastCollectedAt(),
    bookmarkCount: db.getBookmarkRepoIds().length,
    hasAnyData: db.getSnapshotDates().length > 0,
  };
}

/**
 * 导出静态托管所需的 JSON 数据到目标目录（供 GitHub Actions + GitHub Pages / Vercel 使用）
 */
export function exportStaticJsonData(db: AppDatabase, outDir = path.join(PROJECT_ROOT, 'public', 'data')): { files: number } {
  fs.mkdirSync(path.join(outDir, 'boards'), { recursive: true });
  fs.mkdirSync(path.join(outDir, 'history'), { recursive: true });
  let files = 0;
  const writeJson = (relPath: string, data: unknown) => {
    const full = path.join(outDir, relPath);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, JSON.stringify(data), 'utf8');
    files += 1;
  };

  const overview = buildOverview(db);
  const enabledScopes = ['all', ...overview.domains.filter((d) => d.enabled).map((d) => d.id)];

  // 导出每个 scope 的最新各榜单（Top 100）
  for (const scope of enabledScopes) {
    const payload: Record<string, BoardResponse> = {
      stars: executeBoardQuery({ db }, { scope, kind: 'stars', period: 'day', limit: 100 }),
      day: executeBoardQuery({ db }, { scope, kind: 'growth', period: 'day', limit: 100 }),
      week: executeBoardQuery({ db }, { scope, kind: 'growth', period: 'week', limit: 100 }),
      month: executeBoardQuery({ db }, { scope, kind: 'growth', period: 'month', limit: 100 }),
    };
    writeJson(`boards/${scope}.json`, payload);
  }

  // 导出历史日期索引：每天每个 scope 的日增与总星 Top 50（供静态模式历史回看）
  const dates = overview.availableDates.slice(0, 365); // 最多保留最近一年
  for (const date of dates) {
    for (const scope of enabledScopes) {
      writeJson(`history/${date}/${scope}.json`, {
        stars: executeBoardQuery({ db }, { scope, kind: 'stars', period: 'day', date, limit: 50 }),
        day: executeBoardQuery({ db }, { scope, kind: 'growth', period: 'day', date, limit: 50 }),
      });
    }
  }

  writeJson('manifest.json', {
    generatedAt: new Date().toISOString(),
    overview,
  });

  return { files };
}
