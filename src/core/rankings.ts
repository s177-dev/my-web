import type {
  BoardKind,
  BoardMeta,
  BoardResponse,
  BookmarkItem,
  GlobalRules,
  GrowthPeriod,
  RankItem,
  RepoRecord,
  ScopeKey,
} from '../shared/types';

export interface ComputeBoardParams {
  repos: RepoRecord[];
  scope: ScopeKey;
  kind: BoardKind;
  period: GrowthPeriod;
  targetDate: string | null; // null = 最新
  limit: number;
  includeResource: boolean;
  language?: string | null;
  sortByDailyAvg?: boolean; // 漏抓多天累计时，可选按日均排序
  enabledDomainIds: Set<string>;
  globalRules: GlobalRules;
  bookmarkIds: Set<number>;
  snapshotDatesAsc: string[]; // 升序排列的全部快照日期 YYYY-MM-DD
  latestSnapshotDate: string | null;
  earliestSnapshotDate: string | null;
  lastCollectedAt: string | null;
  getStarsForDate: (date: string) => Map<number, number>;
  getSparkline: (repoId: number, upToDate: string) => { date: string; stars: number }[];
}

const DAY_MS = 24 * 3600 * 1000;

export function dateToUtcMs(dateStr: string): number {
  return Date.parse(`${dateStr}T00:00:00Z`);
}

export function diffDays(later: string, earlier: string): number {
  return Math.round((dateToUtcMs(later) - dateToUtcMs(earlier)) / DAY_MS);
}

export function addDays(dateStr: string, days: number): string {
  const ms = dateToUtcMs(dateStr) + days * DAY_MS;
  return new Date(ms).toISOString().slice(0, 10);
}

/** 在升序日期数组中找 <= target 的最大日期，找不到返回 null */
export function findLatestDateOnOrBefore(datesAsc: string[], target: string): string | null {
  let lo = 0;
  let hi = datesAsc.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (datesAsc[mid] <= target) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans >= 0 ? datesAsc[ans] : null;
}

interface BaseResolution {
  baseDate: string | null;
  daysDiff: number | null;
  isPartial: boolean;
  notice: string | null;
}

/**
 * 解析增长榜的基准快照日期。
 * - 日增：优先昨天；昨天缺失则取早于 actualDate 的最近快照，标记间隔天数。
 * - 周/月：优先找距 actualDate 为 T 天（容差 ±20% 且 ≥1 天）的最近快照；不够 T 天则取最早可对比快照并标记积累中。
 */
export function resolveBaseDate(
  actualDate: string,
  period: GrowthPeriod,
  datesBeforeAsc: string[], // 严格 < actualDate 的快照日期（升序）
): BaseResolution {
  const targetDays = period === 'day' ? 1 : period === 'week' ? 7 : 30;
  const periodName = period === 'day' ? '日' : period === 'week' ? '周' : '月';

  if (datesBeforeAsc.length === 0) {
    return { baseDate: null, daysDiff: null, isPartial: false, notice: null };
  }

  if (period === 'day') {
    const yesterday = addDays(actualDate, -1);
    if (datesBeforeAsc.includes(yesterday)) {
      return { baseDate: yesterday, daysDiff: 1, isPartial: false, notice: null };
    }
    const nearest = datesBeforeAsc[datesBeforeAsc.length - 1];
    const gap = diffDays(actualDate, nearest);
    return {
      baseDate: nearest,
      daysDiff: gap,
      isPartial: false,
      notice: `昨日（${yesterday}）无快照，当前日增榜为距最近采集日（${nearest}）的 ${gap} 天累计增长，可切换「日均」排序`,
    };
  }

  const expectedBase = addDays(actualDate, -targetDays);
  const minAcceptable = Math.max(1, Math.floor(targetDays * 0.8));
  const maxAcceptable = Math.ceil(targetDays * 1.2);

  let bestInWindow: { date: string; gap: number; score: number } | null = null;
  let bestOverall: { date: string; gap: number; score: number } | null = null;

  for (const d of datesBeforeAsc) {
    const gap = diffDays(actualDate, d);
    if (gap < 1) continue;
    const score = Math.abs(dateToUtcMs(d) - dateToUtcMs(expectedBase));
    if (!bestOverall || score < bestOverall.score) bestOverall = { date: d, gap, score };
    if (gap >= minAcceptable && gap <= maxAcceptable) {
      if (!bestInWindow || score < bestInWindow.score) bestInWindow = { date: d, gap, score };
    }
  }

  if (bestInWindow) {
    return {
      baseDate: bestInWindow.date,
      daysDiff: bestInWindow.gap,
      isPartial: bestInWindow.gap !== targetDays,
      notice:
        bestInWindow.gap !== targetDays
          ? `未找到 ${targetDays} 天前整的快照，已按最接近的基准日（${bestInWindow.date}，近 ${bestInWindow.gap} 天）计算${periodName}增`
          : null,
    };
  }

  const oldest = datesBeforeAsc[0];
  const maxGap = diffDays(actualDate, oldest);

  if (maxGap < minAcceptable) {
    // 历史还不够周期长度：用所有已积累天数计算
    return {
      baseDate: oldest,
      daysDiff: maxGap,
      isPartial: true,
      notice: `${periodName}榜数据积累中：当前已积累 ${maxGap} 天快照，暂按近 ${maxGap} 天增长展示，满 ${targetDays} 天后自动变为标准周期`,
    };
  }

  // 有更早的历史，只是目标窗口缺失：取离目标最近的日期
  const fallback = bestOverall!;
  return {
    baseDate: fallback.date,
    daysDiff: fallback.gap,
    isPartial: true,
    notice: `${targetDays} 天前附近缺少快照，已按最接近的基准日（${fallback.date}，近 ${fallback.gap} 天）计算${periodName}增`,
  };
}

function baseFilterRepos(
  repos: RepoRecord[],
  params: ComputeBoardParams,
): RepoRecord[] {
  const { scope, includeResource, language, enabledDomainIds, globalRules, bookmarkIds } = params;
  return repos.filter((r) => {
    // 范围过滤：全站总榜要求至少命中一个当前启用的领域
    if (scope === 'all') {
      if (!r.domains.some((id) => enabledDomainIds.has(id))) return false;
    } else {
      if (!enabledDomainIds.has(scope) || !r.domains.includes(scope)) return false;
    }
    if (!includeResource && r.isResource) return false;
    if (globalRules.excludeForks && r.fork) return false;
    if (globalRules.excludeArchived && r.archived) return false;
    if (language && language !== 'all' && r.language !== language) return false;
    return true;
  });
}

export function computeBoard(params: ComputeBoardParams): BoardResponse {
  const {
    kind,
    period,
    targetDate,
    limit,
    bookmarkIds,
    snapshotDatesAsc,
    latestSnapshotDate,
    earliestSnapshotDate,
    lastCollectedAt,
  } = params;

  const safeLimit = Math.min(500, Math.max(1, Number.isFinite(limit) ? limit : 50));

  const baseMeta: BoardMeta = {
    scope: params.scope,
    kind,
    period,
    targetDate,
    actualDate: null,
    baseDate: null,
    daysDiff: null,
    isHistorical: Boolean(targetDate),
    fallbackNotice: null,
    isRisingFallback: false,
    isPartialWeekOrMonth: false,
    totalCandidates: 0,
    lastCollectedAt,
    latestSnapshotDate,
    earliestSnapshotDate,
  };

  if (snapshotDatesAsc.length === 0 || !latestSnapshotDate) {
    return {
      meta: {
        ...baseMeta,
        fallbackNotice: '还没有任何采集快照。请点击右上角「立即更新」开始首次采集（采集期间可正常浏览页面，完成后榜单会自动出现）。',
      },
      items: [],
    };
  }

  // 1. 确定数据日期 actualDate
  let actualDate = latestSnapshotDate;
  let dateNotice: string | null = null;
  if (targetDate) {
    const found = findLatestDateOnOrBefore(snapshotDatesAsc, targetDate);
    if (found) {
      actualDate = found;
      if (found !== targetDate) {
        dateNotice = `所选日期（${targetDate}）未采集，已展示最近采集日（${found}）的数据`;
      }
    } else {
      actualDate = snapshotDatesAsc[0];
      dateNotice = `所选日期（${targetDate}）早于最早采集日，已展示最早采集日（${actualDate}）的数据`;
    }
  }

  baseMeta.actualDate = actualDate;
  baseMeta.isHistorical = targetDate != null && targetDate !== latestSnapshotDate;
  baseMeta.fallbackNotice = dateNotice;

  const starsMap = params.getStarsForDate(actualDate);
  const candidates = baseFilterRepos(params.repos, params).filter((r) => starsMap.has(r.id));

  const makeSparklineGetter = (id: number) => params.getSparkline(id, actualDate);

  // 2. 高 Star 榜
  if (kind === 'stars') {
    const sorted = [...candidates].sort((a, b) => {
      const diff = starsMap.get(b.id)! - starsMap.get(a.id)!;
      return diff !== 0 ? diff : a.fullName.localeCompare(b.fullName);
    });
    const top = sorted.slice(0, safeLimit);
    baseMeta.totalCandidates = sorted.length;
    const items: RankItem[] = top.map((repo, idx) => ({
      rank: idx + 1,
      repo: { ...repo, stars: starsMap.get(repo.id)! },
      stars: starsMap.get(repo.id)!,
      delta: null,
      daysDiff: null,
      dailyAvgDelta: null,
      periodLabel: '总 Star',
      sparkline: makeSparklineGetter(repo.id),
      isBookmarked: bookmarkIds.has(repo.id),
      isNewRisingFallback: false,
    }));
    return { meta: baseMeta, items };
  }

  // 3. 增长榜
  const datesBefore = snapshotDatesAsc.filter((d) => d < actualDate);
  const resolution = resolveBaseDate(actualDate, period, datesBefore);
  const targetDays = period === 'day' ? 1 : period === 'week' ? 7 : 30;

  // 无可用基准快照 -> 触发新星过渡
  if (!resolution.baseDate || resolution.daysDiff == null) {
    return buildRisingFallback(params, actualDate, candidates, dateNotice, targetDays, baseMeta, makeSparklineGetter, safeLimit);
  }

  const baseStarsMap = params.getStarsForDate(resolution.baseDate);
  const periodLabelBase = period === 'day' ? '今日' : period === 'week' ? '近7天' : '近30天';

  interface GrowthRow {
    repo: RepoRecord;
    stars: number;
    delta: number;
    daysDiff: number;
  }

  const rows: GrowthRow[] = [];
  for (const r of candidates) {
    const baseStars = baseStarsMap.get(r.id);
    if (baseStars === undefined) continue; // 基准日尚未入池的新项目没有可比基数，跳过（它们会出现在新星池或明日增长榜）
    const curStars = starsMap.get(r.id)!;
    rows.push({
      repo: r,
      stars: curStars,
      delta: curStars - baseStars,
      daysDiff: resolution.daysDiff!,
    });
  }

  // 若基准日存在但几乎没有任何交集（极端情况：清库重抓或换池），也走新星过渡兜底
  if (rows.length === 0) {
    return buildRisingFallback(params, actualDate, candidates, dateNotice, targetDays, baseMeta, makeSparklineGetter, safeLimit);
  }

  rows.sort((a, b) => {
    const valA = params.sortByDailyAvg ? a.delta / a.daysDiff : a.delta;
    const valB = params.sortByDailyAvg ? b.delta / b.daysDiff : b.delta;
    if (valB !== valA) return valB - valA;
    if (b.delta !== a.delta) return b.delta - a.delta;
    return b.stars - a.stars;
  });

  const top = rows.slice(0, safeLimit);
  baseMeta.baseDate = resolution.baseDate;
  baseMeta.daysDiff = resolution.daysDiff;
  baseMeta.isPartialWeekOrMonth = resolution.isPartial;
  baseMeta.totalCandidates = rows.length;
  const notices = [dateNotice, resolution.notice].filter(Boolean);
  baseMeta.fallbackNotice = notices.length > 0 ? notices.join('；') : null;

  const items: RankItem[] = top.map((row, idx) => {
    const gapLabel =
      row.daysDiff === targetDays
        ? periodLabelBase
        : period === 'day' && row.daysDiff === 1
          ? '今日'
          : `近${row.daysDiff}天`;
    return {
      rank: idx + 1,
      repo: { ...row.repo, stars: row.stars },
      stars: row.stars,
      delta: row.delta,
      daysDiff: row.daysDiff,
      dailyAvgDelta: row.daysDiff > 0 ? row.delta / row.daysDiff : row.delta,
      periodLabel: params.sortByDailyAvg ? `${gapLabel}·日均` : gapLabel,
      sparkline: makeSparklineGetter(row.repo.id),
      isBookmarked: bookmarkIds.has(row.repo.id),
      isNewRisingFallback: false,
    };
  });

  return { meta: baseMeta, items };
}

function buildRisingFallback(
  params: ComputeBoardParams,
  actualDate: string,
  candidates: RepoRecord[],
  dateNotice: string | null,
  targetDays: number,
  baseMeta: BoardMeta,
  getSparkline: (id: number) => { date: string; stars: number }[],
  safeLimit: number,
): BoardResponse {
  const cutoff = addDays(actualDate, -90);
  // 按真实创建时间判定新星（无论来自新星通道还是热门通道搜到的新项目都算）
  const isRising = (r: RepoRecord) => r.matchedInRisingPool || r.createdAt.slice(0, 10) >= cutoff;
  const risingSorted = candidates.filter(isRising).sort((a, b) => b.stars - a.stars || a.fullName.localeCompare(b.fullName));

  // 若某领域新星数过少，用该领域候选热门项目补足到至少 20 个，避免首日过渡榜过于空旷
  const pool = [...risingSorted];
  if (pool.length < Math.min(20, safeLimit)) {
    const existingIds = new Set(pool.map((r) => r.id));
    const fillers = candidates
      .filter((r) => !existingIds.has(r.id))
      .sort((a, b) => b.stars - a.stars || a.fullName.localeCompare(b.fullName))
      .slice(0, Math.min(20, safeLimit) - pool.length);
    pool.push(...fillers);
  }

  const top = pool.slice(0, safeLimit);
  const periodName = params.period === 'day' ? '日增' : params.period === 'week' ? '周增' : '月增';
  const transitionNotice = `暂无足够历史快照计算${periodName}差值：当前为「新星过渡模式」，展示近 90 天创建的高星项目（按总 Star 排序，数值非日增）。继续积累每日快照后将自动切换为真实增长榜。`;

  const items: RankItem[] = top.map((repo, idx) => ({
    rank: idx + 1,
    repo: { ...repo, stars: repo.stars },
    stars: repo.stars,
    delta: null,
    daysDiff: null,
    dailyAvgDelta: null,
    periodLabel: '近90天新星',
    sparkline: getSparkline(repo.id),
    isBookmarked: params.bookmarkIds.has(repo.id),
    isNewRisingFallback: true,
  }));

  return {
    meta: {
      ...baseMeta,
      baseDate: null,
      daysDiff: null,
      isRisingFallback: true,
      isPartialWeekOrMonth: false,
      totalCandidates: pool.length,
      fallbackNotice: [dateNotice, transitionNotice].filter(Boolean).join('；'),
    },
    items,
  };
}

export interface BookmarkComputeDeps {
  reposById: Map<number, RepoRecord>;
  latestSnapshotDate: string | null;
  snapshotDatesAsc: string[];
  getStarsForDate: (date: string) => Map<number, number>;
  getSparkline: (repoId: number) => { date: string; stars: number }[];
}

export function computeBookmarkItems(
  bookmarks: { repoId: number; note: string; createdAt: string }[],
  deps: BookmarkComputeDeps,
): BookmarkItem[] {
  const { reposById, latestSnapshotDate, snapshotDatesAsc, getStarsForDate, getSparkline } = deps;
  if (!latestSnapshotDate) {
    return bookmarks
      .filter((b) => reposById.has(b.repoId))
      .map((b) => {
        const repo = reposById.get(b.repoId)!;
        return {
          repo,
          note: b.note,
          bookmarkedAt: b.createdAt,
          currentStars: repo.stars,
          deltaDay: null,
          deltaWeek: null,
          sparkline: getSparkline(repo.id),
        };
      });
  }

  const latestStars = getStarsForDate(latestSnapshotDate);
  const datesBefore = snapshotDatesAsc.filter((d) => d < latestSnapshotDate);

  // 日增基准（最近的前一日快照）
  const dayBaseDate = datesBefore.length > 0 ? datesBefore[datesBefore.length - 1] : null;
  const dayBaseStars = dayBaseDate ? getStarsForDate(dayBaseDate) : null;

  // 周增基准（最接近 7 天前）
  const weekResolution = resolveBaseDate(latestSnapshotDate, 'week', datesBefore);
  const weekBaseStars = weekResolution.baseDate ? getStarsForDate(weekResolution.baseDate) : null;

  const result: BookmarkItem[] = [];
  for (const b of bookmarks) {
    const repo = reposById.get(b.repoId);
    if (!repo) continue;
    const cur = latestStars.get(repo.id) ?? repo.stars;
    const dayB = dayBaseStars?.get(repo.id);
    const weekB = weekBaseStars?.get(repo.id);
    result.push({
      repo: { ...repo, stars: cur },
      note: b.note,
      bookmarkedAt: b.createdAt,
      currentStars: cur,
      deltaDay: dayB !== undefined ? cur - dayB : null,
      deltaWeek: weekB !== undefined ? cur - weekB : null,
      sparkline: getSparkline(repo.id),
    });
  }
  return result;
}
