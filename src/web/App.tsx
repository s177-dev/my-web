import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CalendarDays,
  Columns2,
  Github,
  History,
  Info,
  Layers,
  List,
  Loader2,
  Menu,
  Moon,
  RefreshCw,
  Settings as SettingsIcon,
  Sparkles,
  Star,
  Sun,
  Trophy,
  X,
} from 'lucide-react';
import type {
  AppSettings,
  BoardResponse,
  GrowthPeriod,
  OverviewResponse,
  RankItem,
  RepoRecord,
} from '../shared/types';
import { dataProvider, loadStaticBookmarkIds, saveStaticBookmarkRepo, type StatusPayload } from './services/dataProvider';
import { todayLocalStr } from './utils/format';
import { BoardPanel } from './components/BoardPanel';
import { ReadmeDrawer } from './components/ReadmeDrawer';
import { SettingsModal } from './components/SettingsModal';
import { DomainsEditorModal } from './components/DomainsEditorModal';
import { BookmarksView } from './components/BookmarksView';

const COMMON_LANGUAGES = [
  'Python', 'TypeScript', 'JavaScript', 'Go', 'Rust', 'C++', 'C', 'C#', 'Java',
  'Kotlin', 'Swift', 'Dart', 'Ruby', 'PHP', 'Lua', 'Zig', 'Shell',
];

export function App() {
  const isStatic = dataProvider.mode === 'static';

  // ---------- 主题 ----------
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    try {
      return localStorage.getItem('gsr-theme') === 'light' ? 'light' : 'dark';
    } catch {
      return 'dark';
    }
  });
  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    try {
      localStorage.setItem('gsr-theme', theme);
    } catch {
      // ignore
    }
  }, [theme]);

  // ---------- 核心状态 ----------
  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [status, setStatus] = useState<StatusPayload | null>(null);

  const [activeNav, setActiveNav] = useState<string>('all'); // 'all' | domainId | 'bookmarks'
  const [layoutMode, setLayoutMode] = useState<'dual' | 'single'>('dual');
  const [rightPeriod, setRightPeriod] = useState<GrowthPeriod>('day');
  const [singleTab, setSingleTab] = useState<'day' | 'week' | 'month' | 'stars'>('day');
  const [limit, setLimit] = useState<number>(50);
  const [includeResource, setIncludeResource] = useState(false);
  const [language, setLanguage] = useState<string>('all');
  const [sortByDailyAvg, setSortByDailyAvg] = useState(false);
  const [targetDate, setTargetDate] = useState<string | null>(null);

  const [starsBoard, setStarsBoard] = useState<BoardResponse | null>(null);
  const [growthBoard, setGrowthBoard] = useState<BoardResponse | null>(null);
  const [loadingStars, setLoadingStars] = useState(false);
  const [loadingGrowth, setLoadingGrowth] = useState(false);

  const [readmeRepo, setReadmeRepo] = useState<RepoRecord | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [showDomains, setShowDomains] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [bookmarkRefreshKey, setBookmarkRefreshKey] = useState(0);
  const [aiPageLoading, setAiPageLoading] = useState(false);
  const [staticBookmarkIds, setStaticBookmarkIds] = useState<Set<number>>(() => loadStaticBookmarkIds());

  const [toast, setToast] = useState<{ id: number; type: 'success' | 'error' | 'info'; text: string } | null>(null);
  const [summaryBanner, setSummaryBanner] = useState<string | null>(null);
  const [dismissedNotice, setDismissedNotice] = useState<string>('');

  const showToast = useCallback((text: string, type: 'success' | 'error' | 'info' = 'info') => {
    const id = Date.now() + Math.random();
    setToast({ id, type, text });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast((cur) => (cur?.id === toast.id ? null : cur)), 4500);
    return () => clearTimeout(t);
  }, [toast]);

  // ---------- 数据拉取 ----------
  const effectiveScope = activeNav === 'bookmarks' ? 'all' : activeNav;
  const effectiveGrowthPeriod: GrowthPeriod =
    layoutMode === 'single' ? (singleTab === 'stars' ? rightPeriod : singleTab) : rightPeriod;

  const loadOverview = useCallback(async () => {
    try {
      const o = await dataProvider.getOverview();
      setOverview(o);
    } catch (err) {
      console.warn('overview load failed', err);
    }
  }, []);

  const queryParamsRef = useRef({ scope: effectiveScope, limit, includeResource, language, targetDate, sortByDailyAvg });
  queryParamsRef.current = { scope: effectiveScope, limit, includeResource, language, targetDate, sortByDailyAvg };

  const reqSeqRef = useRef(0);
  const loadBoards = useCallback(
    async (opts: { silent?: boolean; scope?: string; period?: GrowthPeriod } = {}) => {
      const seq = ++reqSeqRef.current;
      const cur = queryParamsRef.current;
      const scope = opts.scope ?? cur.scope;
      const period = opts.period ?? effectiveGrowthPeriod;

      if (!opts.silent) {
        setLoadingStars(true);
        setLoadingGrowth(true);
      }

      const starsPromise = dataProvider
        .getBoard({
          scope,
          kind: 'stars',
          period: 'day',
          limit: cur.limit,
          includeResource: cur.includeResource,
          language: cur.language,
          date: cur.targetDate,
        })
        .then((res) => {
          if (seq === reqSeqRef.current) setStarsBoard(res);
        })
        .catch((err) => {
          if (!opts.silent) console.warn(err);
        })
        .finally(() => {
          if (seq === reqSeqRef.current && !opts.silent) setLoadingStars(false);
        });

      const growthPromise = dataProvider
        .getBoard({
          scope,
          kind: 'growth',
          period,
          limit: cur.limit,
          includeResource: cur.includeResource,
          language: cur.language,
          date: cur.targetDate,
          sortByDailyAvg: cur.sortByDailyAvg,
        })
        .then((res) => {
          if (seq === reqSeqRef.current) setGrowthBoard(res);
        })
        .catch((err) => {
          if (!opts.silent) console.warn(err);
        })
        .finally(() => {
          if (seq === reqSeqRef.current && !opts.silent) setLoadingGrowth(false);
        });

      await Promise.all([starsPromise, growthPromise]);
    },
    // effectiveGrowthPeriod 变化时需要重新拉增长榜
    [effectiveGrowthPeriod],
  );

  // 初始化拉取设置与 overview
  useEffect(() => {
    void loadOverview();
    dataProvider
      .getSettings()
      .then(setSettings)
      .catch(() => undefined);
  }, [loadOverview]);

  // 榜单随筛选条件变化自动加载
  useEffect(() => {
    if (activeNav === 'bookmarks') return;
    void loadBoards();
  }, [loadBoards, activeNav, effectiveScope, limit, includeResource, language, targetDate, sortByDailyAvg]);

  // 状态轮询：驱动采集进度条、分阶段自动刷新榜单、AI 简介后台刷新
  const pollStateRef = useRef({ wasRunning: false, tick: 0 });
  useEffect(() => {
    let disposed = false;
    const tick = async () => {
      if (document.hidden) return;
      try {
        const st = await dataProvider.getStatus();
        if (disposed) return;
        setStatus(st);

        const prev = pollStateRef.current;
        prev.tick += 1;
        if (prev.wasRunning && !st.progress.running) {
          // 采集刚结束：立即刷新并给出结果横幅
          setSummaryBanner(st.progress.summary);
          void loadOverview();
          void loadBoards({ silent: true });
        } else if (st.progress.running && prev.tick % 3 === 0 && !queryParamsRef.current.targetDate) {
          // 采集进行中：每 ~7.5 秒静默刷新已落库的分阶段榜单
          void loadOverview();
          void loadBoards({ silent: true });
        } else if (st.ai.running && prev.tick % 3 === 1) {
          // AI 简介后台生成中：定期静默刷新以显示新翻译的中文简介
          void loadBoards({ silent: true });
        }
        prev.wasRunning = st.progress.running;
      } catch {
        // 状态接口短暂不可达时静默忽略，不打扰用户
      }
    };

    void tick();
    const timer = setInterval(() => void tick(), 2500);
    return () => {
      disposed = true;
      clearInterval(timer);
    };
  }, [loadBoards, loadOverview]);

  // ---------- 操作处理 ----------
  const handleStartCollect = async () => {
    try {
      const res = await dataProvider.startCollect();
      showToast(res.message, res.started ? 'success' : 'info');
      setSummaryBanner(null);
      const st = await dataProvider.getStatus();
      setStatus(st);
      pollStateRef.current.wasRunning = st.progress.running;
    } catch (err) {
      showToast((err as Error).message, 'error');
    }
  };

  const isRepoBookmarked = useCallback(
    (repoId: number) => {
      if (isStatic) return staticBookmarkIds.has(repoId);
      const found =
        starsBoard?.items.find((i) => i.repo.id === repoId) ||
        growthBoard?.items.find((i) => i.repo.id === repoId);
      return found ? found.isBookmarked : false;
    },
    [isStatic, staticBookmarkIds, starsBoard, growthBoard],
  );

  const handleToggleBookmarkRepo = async (repo: RepoRecord) => {
    const currentlyBookmarked = isRepoBookmarked(repo.id);
    // 乐观更新本地榜单与计数
    const flip = (b: BoardResponse | null): BoardResponse | null =>
      b
        ? { ...b, items: b.items.map((it) => (it.repo.id === repo.id ? { ...it, isBookmarked: !currentlyBookmarked } : it)) }
        : b;
    setStarsBoard((prev) => flip(prev));
    setGrowthBoard((prev) => flip(prev));
    if (isStatic) {
      const next = new Set(staticBookmarkIds);
      if (currentlyBookmarked) next.delete(repo.id);
      else {
        next.add(repo.id);
        saveStaticBookmarkRepo(repo);
      }
      setStaticBookmarkIds(next);
    }
    setOverview((prev) => (prev ? { ...prev, bookmarkCount: Math.max(0, prev.bookmarkCount + (currentlyBookmarked ? -1 : 1)) } : prev));
    setBookmarkRefreshKey((k) => k + 1);

    try {
      if (currentlyBookmarked) await dataProvider.removeBookmark(repo.id);
      else await dataProvider.addBookmark(repo.id);
      showToast(currentlyBookmarked ? `已取消关注 ${repo.fullName}` : `已加入我的关注：${repo.fullName}`, 'success');
    } catch (err) {
      showToast((err as Error).message, 'error');
      // 回滚
      setStarsBoard((prev) => (prev ? { ...prev, items: prev.items.map((it) => (it.repo.id === repo.id ? { ...it, isBookmarked: currentlyBookmarked } : it)) } : prev));
      setGrowthBoard((prev) => (prev ? { ...prev, items: prev.items.map((it) => (it.repo.id === repo.id ? { ...it, isBookmarked: currentlyBookmarked } : it)) } : prev));
    }
  };

  const handleToggleBookmarkItem = async (item: RankItem) => {
    await handleToggleBookmarkRepo(item.repo);
  };

  const handleAiTranslatePage = async () => {
    const ids = new Set<number>();
    const source = layoutMode === 'single' && singleTab === 'stars' ? starsBoard?.items : growthBoard?.items;
    const altSource = layoutMode === 'dual' ? starsBoard?.items : undefined;
    for (const it of source || []) ids.add(it.repo.id);
    for (const it of altSource || []) ids.add(it.repo.id);
    if (ids.size === 0) {
      showToast('当前榜单还没有项目可翻译。', 'info');
      return;
    }
    setAiPageLoading(true);
    try {
      const res = await dataProvider.summarizeRepos(Array.from(ids));
      showToast(res.message, res.success > 0 ? 'success' : 'info');
      if (res.success > 0) void loadBoards({ silent: true });
    } catch (err) {
      showToast((err as Error).message, 'error');
    } finally {
      setAiPageLoading(false);
    }
  };

  // ---------- 派生 UI 数据 ----------
  const currentDomain = useMemo(
    () => overview?.domains.find((d) => d.id === activeNav) || null,
    [overview, activeNav],
  );

  const pageTitle = activeNav === 'bookmarks' ? '我的关注' : currentDomain ? `${currentDomain.icon} ${currentDomain.name}` : '🏆 全站总榜';

  const languageOptions = useMemo(() => {
    const set = new Set<string>(COMMON_LANGUAGES);
    for (const it of starsBoard?.items || []) if (it.repo.language) set.add(it.repo.language);
    for (const it of growthBoard?.items || []) if (it.repo.language) set.add(it.repo.language);
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [starsBoard, growthBoard]);

  const progress = status?.progress;
  const isRunning = Boolean(progress?.running);
  const hasDailyAvgOpportunity = Boolean(
    growthBoard && !growthBoard.meta.isRisingFallback && (growthBoard.meta.daysDiff || 1) > 1,
  );

  const activeNotices = useMemo(() => {
    const list: string[] = [];
    const boards =
      layoutMode === 'dual'
        ? [growthBoard, starsBoard]
        : singleTab === 'stars'
          ? [starsBoard]
          : [growthBoard];
    for (const b of boards) {
      const n = b?.meta.fallbackNotice;
      if (n && !list.includes(n)) list.push(n);
    }
    return list.filter((n) => n !== dismissedNotice);
  }, [layoutMode, singleTab, starsBoard, growthBoard, dismissedNotice]);

  const isGrowthFallback =
    (layoutMode === 'single' ? singleTab !== 'stars' : true) && Boolean(growthBoard?.meta.isRisingFallback);

  const navItemClass = (active: boolean) =>
    `w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-medium transition-all ${
      active ? 'bg-accent/15 text-accent shadow-sm ring-1 ring-accent/20' : 'text-ink/85 hover:bg-elevated hover:text-ink'
    }`;

  return (
    <div className="min-h-screen bg-surface text-ink">
      {/* 移动端侧边栏遮罩 */}
      {mobileNavOpen && (
        <div className="fixed inset-0 bg-black/50 z-40 lg:hidden" onClick={() => setMobileNavOpen(false)} />
      )}

      {/* 左侧固定导航 */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 w-60 bg-panel border-r border-line flex flex-col transition-transform duration-200 lg:translate-x-0 ${
          mobileNavOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="px-4 py-4 border-b border-line flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-sky-400 to-blue-600 text-white flex items-center justify-center shadow-md shadow-blue-500/20 shrink-0">
            <Github size={22} />
          </div>
          <div className="min-w-0 flex-1">
            <h1 className="font-bold text-[15px] text-ink leading-tight truncate">StarScope 星榜</h1>
            <p className="text-[10px] text-muted mt-0.5">GitHub 每日多领域榜单</p>
          </div>
          <button
            type="button"
            onClick={() => setMobileNavOpen(false)}
            className="lg:hidden p-1 text-muted hover:text-ink"
          >
            <X size={16} />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-3 space-y-1">
          <button
            type="button"
            onClick={() => {
              setActiveNav('all');
              setMobileNavOpen(false);
            }}
            className={navItemClass(activeNav === 'all')}
          >
            <span className="flex items-center gap-2.5 truncate">
              <Trophy size={15} className="text-amber-400 shrink-0" />
              <span>全站总榜</span>
            </span>
            {overview && overview.totalRepos > 0 && (
              <span className="text-[10px] text-muted font-mono">{overview.totalRepos}</span>
            )}
          </button>

          <div className="pt-3 pb-1.5 px-2 flex items-center justify-between">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-muted">技术领域分榜</span>
            <button
              type="button"
              onClick={() => setShowDomains(true)}
              title="编辑领域规则"
              className="text-muted hover:text-accent"
            >
              <SettingsIcon size={11} />
            </button>
          </div>

          {overview?.domains
            .filter((d) => d.enabled)
            .map((d) => (
              <button
                key={d.id}
                type="button"
                onClick={() => {
                  setActiveNav(d.id);
                  setLanguage('all');
                  setMobileNavOpen(false);
                }}
                className={navItemClass(activeNav === d.id)}
              >
                <span className="flex items-center gap-2.5 truncate">
                  <span className="text-sm shrink-0">{d.icon}</span>
                  <span className="truncate">{d.name}</span>
                </span>
                {d.repoCount > 0 && <span className="text-[10px] text-muted/80 font-mono">{d.repoCount}</span>}
              </button>
            ))}
        </nav>

        {/* 底部固定区 */}
        <div className="p-3 border-t border-line space-y-1.5 bg-panel">
          <button
            type="button"
            onClick={() => {
              setActiveNav('bookmarks');
              setMobileNavOpen(false);
            }}
            className={navItemClass(activeNav === 'bookmarks')}
          >
            <span className="flex items-center gap-2.5">
              <Star size={15} className="text-amber-400" fill={activeNav === 'bookmarks' ? 'currentColor' : 'none'} />
              <span>我的关注</span>
            </span>
            <span className="text-[10px] text-muted font-mono">{overview?.bookmarkCount ?? 0}</span>
          </button>
          <button type="button" onClick={() => setShowDomains(true)} className={navItemClass(false)}>
            <span className="flex items-center gap-2.5">
              <Layers size={15} className="text-muted" />
              <span>领域规则配置</span>
            </span>
          </button>
          <button type="button" onClick={() => setShowSettings(true)} className={navItemClass(false)}>
            <span className="flex items-center gap-2.5">
              <SettingsIcon size={15} className="text-muted" />
              <span>设置</span>
            </span>
          </button>

          <div className="mt-2 rounded-xl bg-surface border border-line p-2.5 text-[10px] space-y-1.5">
            <div className="flex items-center gap-1.5">
              <span className={`w-1.5 h-1.5 rounded-full ${progress?.tokenConfigured || settings?.githubTokenConfigured ? 'bg-gain' : 'bg-amber-400'}`} />
              <span className="text-muted">
                {progress?.tokenConfigured || settings?.githubTokenConfigured ? 'Token 高速模式' : '无 Token · 限速模式'}
              </span>
            </div>
            <div className="text-muted flex items-center justify-between">
              <span>每日定时</span>
              <span className="text-ink/80 font-mono">{settings?.dailyCronTime || '08:00'}</span>
            </div>
            <div className="text-muted flex items-center justify-between">
              <span>最新快照</span>
              <span className="text-ink/80 font-mono">{overview?.latestSnapshotDate || '暂无'}</span>
            </div>
            {status?.ai.running && (
              <div className="pt-1 text-violet-400">
                AI 简介生成中 {status.ai.done}/{status.ai.total}
                <div className="mt-1 h-1 rounded-full bg-elevated overflow-hidden">
                  <div
                    className="h-full bg-violet-500 transition-all"
                    style={{ width: `${status.ai.total ? (status.ai.done / status.ai.total) * 100 : 0}%` }}
                  />
                </div>
              </div>
            )}
          </div>
        </div>
      </aside>

      {/* 右侧主区域 */}
      <div className="lg:pl-60 min-w-0">
        {/* Sticky 顶部工具栏 */}
        <header className="sticky top-0 z-30 bg-surface/90 backdrop-blur-md border-b border-line">
          <div className="max-w-[1680px] mx-auto px-4 sm:px-5 pt-3 pb-2.5 space-y-2.5">
            {/* 第一行：标题 + 主操作 */}
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <button
                  type="button"
                  onClick={() => setMobileNavOpen(true)}
                  className="lg:hidden p-1.5 rounded-lg border border-line bg-panel text-muted"
                >
                  <Menu size={18} />
                </button>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="text-lg font-bold text-ink truncate">{pageTitle}</h2>
                    {targetDate && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-400 text-[11px] font-medium border border-amber-500/25">
                        <History size={11} /> 历史回看
                      </span>
                    )}
                    {isGrowthFallback && !targetDate && (
                      <span className="px-2 py-0.5 rounded-full bg-sky-500/15 text-sky-400 text-[11px] font-medium border border-sky-500/25">
                        新星过渡中
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-muted mt-0.5 truncate">
                    {overview?.lastCollectedAt
                      ? `最近采集完成于 ${overview.lastCollectedAt.slice(0, 16).replace('T', ' ')}（UTC）`
                      : '尚未完成首次采集 · 支持无 Token 直接运行'}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleStartCollect}
                  disabled={isRunning}
                  title={isRunning ? '正在后台采集，页面数据将分阶段更新' : '立即在后台执行一轮全量采集'}
                  className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold transition-all ${
                    isRunning
                      ? 'bg-accent/15 text-accent border border-accent/30 cursor-wait'
                      : 'bg-accent text-white hover:opacity-90 shadow-md shadow-accent/15'
                  }`}
                >
                  {isRunning ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
                  <span className="hidden sm:inline">{isRunning ? `采集中 ${progress?.percent || 0}%` : '立即更新'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
                  className="p-2 rounded-xl border border-line bg-panel text-muted hover:text-ink hover:border-accent/40 transition-colors"
                  title={theme === 'dark' ? '切换为浅色主题' : '切换为深色主题'}
                >
                  {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
                </button>
              </div>
            </div>

            {/* 采集进度条 */}
            {isRunning && progress && (
              <div className="rounded-lg bg-panel border border-line px-3 py-2">
                <div className="flex items-center justify-between text-[11px] mb-1.5 gap-2">
                  <span className="text-accent font-medium truncate flex items-center gap-1.5">
                    <Loader2 size={11} className="animate-spin shrink-0" />
                    {progress.stage}
                  </span>
                  <span className="text-muted shrink-0 font-mono">
                    已拉取 {progress.fetchedRepos} 个项目 · {progress.percent}%
                  </span>
                </div>
                <div className="h-1.5 rounded-full bg-elevated overflow-hidden">
                  <div className="h-full bg-accent transition-all duration-500" style={{ width: `${progress.percent}%` }} />
                </div>
                {progress.errors.length > 0 && (
                  <p className="mt-1.5 text-[10px] text-amber-400 truncate" title={progress.errors.join('\n')}>
                    ⚠ {progress.errors.length} 条提示/重试记录（鼠标悬停查看详情），不影响已抓数据的正常展示。
                  </p>
                )}
              </div>
            )}

            {/* 第二行：筛选与视图控制 */}
            {activeNav !== 'bookmarks' && (
              <div className="flex items-center gap-2 flex-wrap text-xs">
                {/* 历史日期 */}
                <div className="flex items-center gap-1.5 rounded-lg bg-panel border border-line px-2 py-1.5">
                  <CalendarDays size={13} className="text-muted" />
                  <input
                    type="date"
                    value={targetDate || ''}
                    max={todayLocalStr()}
                    onChange={(e) => setTargetDate(e.target.value || null)}
                    className="bg-transparent text-ink text-[11px] focus:outline-none w-[108px]"
                    title="选择日期回看历史榜单（留空为最新）"
                  />
                  {targetDate && (
                    <button
                      type="button"
                      onClick={() => setTargetDate(null)}
                      className="text-[10px] text-accent hover:underline font-medium pr-0.5"
                    >
                      回到最新
                    </button>
                  )}
                </div>
                {overview && overview.availableDates.filter((d) => d !== overview.latestSnapshotDate).length > 0 && !targetDate && (
                  <div className="hidden xl:flex items-center gap-1 text-[10px] text-muted">
                    <span>回看:</span>
                    {overview.availableDates
                      .filter((d) => d !== overview.latestSnapshotDate)
                      .slice(0, 3)
                      .map((d) => (
                        <button
                          key={d}
                          type="button"
                          onClick={() => setTargetDate(d)}
                          className="px-1.5 py-1 rounded bg-panel border border-line hover:border-accent hover:text-accent font-mono"
                        >
                          {d.slice(5)}
                        </button>
                      ))}
                  </div>
                )}

                {/* 语言 */}
                <select
                  value={language}
                  onChange={(e) => setLanguage(e.target.value)}
                  className="rounded-lg bg-panel border border-line px-2.5 py-1.5 text-xs text-ink focus:outline-none focus:border-accent"
                  title="按编程语言筛选当前榜单（基于已入库数据）"
                >
                  <option value="all">全部语言</option>
                  {languageOptions.map((l) => (
                    <option key={l} value={l}>
                      {l}
                    </option>
                  ))}
                </select>

                {/* Top N */}
                <div className="flex items-center p-0.5 rounded-lg bg-panel border border-line">
                  {[20, 50, 100].map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setLimit(n)}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors ${
                        limit === n ? 'bg-accent text-white' : 'text-muted hover:text-ink'
                      }`}
                    >
                      Top {n}
                    </button>
                  ))}
                </div>

                {/* 资源合集开关 */}
                <button
                  type="button"
                  onClick={() => setIncludeResource((v) => !v)}
                  className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-medium transition-colors ${
                    includeResource
                      ? 'bg-purple-500/15 text-purple-400 border-purple-500/35'
                      : 'bg-panel text-muted border-line hover:text-ink'
                  }`}
                  title="默认排除 awesome/书籍/教程等资源合集仓库，点亮后包含它们"
                >
                  包含资源合集
                </button>

                {/* 日均折算开关（仅漏抓多天时出现） */}
                {hasDailyAvgOpportunity && (
                  <button
                    type="button"
                    onClick={() => setSortByDailyAvg((v) => !v)}
                    className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-medium transition-colors ${
                      sortByDailyAvg
                        ? 'bg-amber-500/15 text-amber-400 border-amber-500/35'
                        : 'bg-panel text-muted border-line hover:text-ink'
                    }`}
                    title="当前基准间隔超过 1 天，可切换按日均增长排序"
                  >
                    按日均排序
                  </button>
                )}

                <div className="ml-auto flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleAiTranslatePage}
                    disabled={aiPageLoading || isStatic}
                    title={isStatic ? '静态模式下中文简介由云端 Actions 生成' : '调用已配置的 LLM 为当前页项目生成中文简介'}
                    className="px-2.5 py-1.5 rounded-lg bg-violet-500/10 text-violet-400 border border-violet-500/20 text-[11px] font-medium hover:bg-violet-500/20 flex items-center gap-1 disabled:opacity-40"
                  >
                    {aiPageLoading ? <Loader2 size={11} className="animate-spin" /> : <Sparkles size={11} />}
                    <span className="hidden sm:inline">翻译本页</span>
                  </button>

                  <div className="flex items-center p-0.5 rounded-lg bg-panel border border-line">
                    <button
                      type="button"
                      onClick={() => setLayoutMode('dual')}
                      title="双栏并排：左高Star榜、右增长榜"
                      className={`px-2 py-1 rounded-md flex items-center gap-1 text-[11px] font-medium ${
                        layoutMode === 'dual' ? 'bg-accent text-white' : 'text-muted hover:text-ink'
                      }`}
                    >
                      <Columns2 size={12} />
                      <span className="hidden sm:inline">双榜并排</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setLayoutMode('single')}
                      title="单栏模式：切换查看完整长榜单"
                      className={`px-2 py-1 rounded-md flex items-center gap-1 text-[11px] font-medium ${
                        layoutMode === 'single' ? 'bg-accent text-white' : 'text-muted hover:text-ink'
                      }`}
                    >
                      <List size={12} />
                      <span className="hidden sm:inline">单栏长表</span>
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </header>

        {/* 主体内容 */}
        <main className="max-w-[1680px] mx-auto p-4 sm:p-5">
          {/* 采集完成横幅 */}
          {summaryBanner && (
            <div className="mb-4 rounded-xl border border-gain/25 bg-gain/10 px-4 py-3 flex items-start justify-between gap-3 text-xs text-gain">
              <span className="leading-relaxed">{summaryBanner}</span>
              <button type="button" onClick={() => setSummaryBanner(null)} className="text-gain/80 hover:text-gain shrink-0">
                <X size={14} />
              </button>
            </div>
          )}

          {/* 口径/日期提示横幅 */}
          {activeNav !== 'bookmarks' &&
            activeNotices.map((notice) => {
              const isBlue = notice.includes('新星过渡');
              return (
                <div
                  key={notice}
                  className={`mb-3.5 rounded-xl border px-4 py-3 flex items-start justify-between gap-3 text-xs leading-relaxed ${
                    isBlue
                      ? 'border-sky-500/25 bg-sky-500/10 text-sky-300'
                      : 'border-amber-500/25 bg-amber-500/10 text-amber-300'
                  }`}
                >
                  <span className="flex items-start gap-2">
                    {isBlue ? (
                      <Info size={15} className="shrink-0 mt-0.5" />
                    ) : (
                      <AlertTriangle size={15} className="shrink-0 mt-0.5" />
                    )}
                    <span>{notice}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setDismissedNotice(notice)}
                    className="opacity-70 hover:opacity-100 shrink-0"
                  >
                    <X size={14} />
                  </button>
                </div>
              );
            })}

          {activeNav === 'bookmarks' ? (
            <BookmarksView
              refreshKey={bookmarkRefreshKey}
              onToggleBookmark={handleToggleBookmarkRepo}
              onOpenReadme={(r) => setReadmeRepo(r)}
              onToast={showToast}
              staticMode={isStatic}
            />
          ) : layoutMode === 'dual' ? (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
              <BoardPanel
                variant="stars"
                data={starsBoard}
                loading={loadingStars}
                onToggleBookmark={handleToggleBookmarkItem}
                onOpenReadme={(r) => setReadmeRepo(r)}
                onStartCollect={handleStartCollect}
                startingCollect={isRunning}
              />
              <BoardPanel
                variant="growth"
                data={growthBoard}
                loading={loadingGrowth}
                period={rightPeriod}
                onPeriodChange={(p) => setRightPeriod(p)}
                onToggleBookmark={handleToggleBookmarkItem}
                onOpenReadme={(r) => setReadmeRepo(r)}
                onStartCollect={handleStartCollect}
                startingCollect={isRunning}
              />
            </div>
          ) : (
            <div>
              <div className="mb-4 flex items-center gap-2 flex-wrap p-1.5 rounded-2xl bg-panel border border-line w-fit">
                {(
                  [
                    { k: 'day', label: '📈 日增榜' },
                    { k: 'week', label: '📅 周增榜' },
                    { k: 'month', label: '🗓️ 月增榜' },
                    { k: 'stars', label: '⭐ 高 Star 榜' },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.k}
                    type="button"
                    onClick={() => setSingleTab(t.k)}
                    className={`px-4 py-2 rounded-xl text-xs font-semibold transition-colors ${
                      singleTab === t.k ? 'bg-accent text-white shadow' : 'text-muted hover:text-ink'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              {singleTab === 'stars' ? (
                <BoardPanel
                  variant="stars"
                  data={starsBoard}
                  loading={loadingStars}
                  onToggleBookmark={handleToggleBookmarkItem}
                  onOpenReadme={(r) => setReadmeRepo(r)}
                  onStartCollect={handleStartCollect}
                  startingCollect={isRunning}
                  wide
                />
              ) : (
                <BoardPanel
                  variant="growth"
                  data={growthBoard}
                  loading={loadingGrowth}
                  showPeriodTabs={false}
                  onToggleBookmark={handleToggleBookmarkItem}
                  onOpenReadme={(r) => setReadmeRepo(r)}
                  onStartCollect={handleStartCollect}
                  startingCollect={isRunning}
                  wide
                />
              )}
            </div>
          )}
        </main>
      </div>

      {/* 弹窗与抽屉 */}
      <ReadmeDrawer repo={readmeRepo} onClose={() => setReadmeRepo(null)} />
      {showSettings && (
        <SettingsModal
          initial={settings}
          onClose={() => setShowSettings(false)}
          onSaved={(s) => {
            setSettings(s);
            showToast('设置已保存', 'success');
          }}
        />
      )}
      {showDomains && (
        <DomainsEditorModal
          onClose={() => setShowDomains(false)}
          onSaved={(o, msg) => {
            setOverview(o);
            showToast(msg, 'success');
            void loadBoards({ silent: true });
          }}
        />
      )}

      {/* Toast 通知 */}
      {toast && (
        <div className="fixed bottom-5 right-5 z-[60] max-w-md">
          <div
            className={`px-4 py-3 rounded-xl shadow-2xl border text-xs leading-relaxed flex items-start gap-2.5 backdrop-blur-md ${
              toast.type === 'success'
                ? 'bg-panel/95 border-gain/40 text-ink'
                : toast.type === 'error'
                  ? 'bg-panel/95 border-red-500/40 text-ink'
                  : 'bg-panel/95 border-accent/40 text-ink'
            }`}
          >
            <span
              className={`w-2 h-2 rounded-full mt-1 shrink-0 ${
                toast.type === 'success' ? 'bg-gain' : toast.type === 'error' ? 'bg-red-400' : 'bg-accent'
              }`}
            />
            <span className="flex-1">{toast.text}</span>
            <button type="button" onClick={() => setToast(null)} className="text-muted hover:text-ink">
              <X size={13} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
