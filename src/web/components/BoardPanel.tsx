import { Flame, Loader2, RefreshCw, Star, TrendingUp } from 'lucide-react';
import type { BoardResponse, GrowthPeriod, RankItem, RepoRecord } from '../../shared/types';
import { RepoCard } from './RepoCard';

interface BoardPanelProps {
  variant: 'stars' | 'growth';
  data: BoardResponse | null;
  loading: boolean;
  period?: GrowthPeriod;
  onPeriodChange?: (p: GrowthPeriod) => void;
  onToggleBookmark: (item: RankItem) => void;
  onOpenReadme: (repo: RepoRecord) => void;
  onStartCollect: () => void;
  startingCollect?: boolean;
  showPeriodTabs?: boolean;
  wide?: boolean;
}

function SkeletonList() {
  return (
    <div className="space-y-3">
      {Array.from({ length: 4 }).map((_, i) => (
        <div key={i} className="rounded-xl border border-line bg-panel p-4 animate-pulse">
          <div className="flex items-center gap-3">
            <div className="w-7 h-7 rounded-lg bg-elevated" />
            <div className="w-9 h-9 rounded-lg bg-elevated" />
            <div className="flex-1 space-y-2">
              <div className="h-4 bg-elevated rounded w-2/5" />
              <div className="h-3 bg-elevated rounded w-4/5" />
            </div>
          </div>
          <div className="mt-4 h-3 bg-elevated rounded w-3/5" />
        </div>
      ))}
    </div>
  );
}

export function BoardPanel({
  variant,
  data,
  loading,
  period,
  onPeriodChange,
  onToggleBookmark,
  onOpenReadme,
  onStartCollect,
  startingCollect,
  showPeriodTabs = true,
  wide = false,
}: BoardPanelProps) {
  const meta = data?.meta;
  const items = data?.items || [];
  const noDataAtAll = Boolean(meta && !meta.actualDate);
  const isGrowth = variant === 'growth';

  const subtitle = (() => {
    if (!meta || !meta.actualDate) return '';
    if (!isGrowth) {
      return `截至 ${meta.actualDate} 的总 Star 排名`;
    }
    if (meta.isRisingFallback) {
      return '近 90 天创建的高星新星（过渡数据）';
    }
    if (meta.daysDiff === 1) return `较昨日（${meta.baseDate}）增长`;
    if (meta.baseDate) return `较 ${meta.baseDate} 增长（近 ${meta.daysDiff} 天）`;
    return '';
  })();

  return (
    <section className="rounded-2xl border border-line bg-surface/60 p-3.5 sm:p-4 min-w-0">
      {/* 面板头部 */}
      <div className="mb-3.5 px-1">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2">
            <span
              className={`w-8 h-8 rounded-xl flex items-center justify-center ${
                isGrowth ? 'bg-gain/15 text-gain' : 'bg-amber-400/15 text-amber-400'
              }`}
            >
              {isGrowth ? <TrendingUp size={18} /> : <Star size={18} fill="currentColor" />}
            </span>
            <div>
              <h2 className="font-bold text-[16px] text-ink leading-tight">
                {isGrowth ? 'Star 增长榜' : '高 Star 总榜'}
              </h2>
              <p className="text-[11px] text-muted mt-0.5">{subtitle || '等待数据加载…'}</p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {isGrowth && showPeriodTabs && (
              <div className="flex items-center p-0.5 rounded-lg bg-panel border border-line">
                {(
                  [
                    { k: 'day', label: '日增' },
                    { k: 'week', label: '周增' },
                    { k: 'month', label: '月增' },
                  ] as { k: GrowthPeriod; label: string }[]
                ).map((t) => (
                  <button
                    key={t.k}
                    type="button"
                    onClick={() => onPeriodChange?.(t.k)}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors ${
                      (period || 'day') === t.k
                        ? 'bg-accent text-white shadow-sm'
                        : 'text-muted hover:text-ink'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            )}
            {meta && meta.actualDate && (
              <span className="text-[11px] text-muted hidden sm:inline">
                候选 {meta.totalCandidates}
              </span>
            )}
          </div>
        </div>

        {isGrowth && meta?.isPartialWeekOrMonth && (
          <div className="mt-2 inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded bg-sky-500/10 text-sky-400 border border-sky-500/20">
            数据积累中（未满标准周期）
          </div>
        )}
      </div>

      {/* 列表主体 */}
      {loading && items.length === 0 ? (
        <SkeletonList />
      ) : items.length === 0 ? (
        <div className="rounded-xl border border-dashed border-line bg-panel/60 py-12 px-6 text-center">
          {noDataAtAll ? (
            <>
              <div className="mx-auto w-14 h-14 rounded-2xl bg-accent/10 text-accent flex items-center justify-center mb-4">
                <Flame size={28} />
              </div>
              <h3 className="text-base font-semibold text-ink">还没有采集到项目数据</h3>
              <p className="mt-2 text-xs text-muted max-w-sm mx-auto leading-relaxed">
                点击开始首次采集。无 Token 限速模式预计 5~8 分钟，配置 Token 后约 2 分钟；抓取过程中每完成一个领域就会自动显示对应榜单。
              </p>
              <button
                type="button"
                onClick={onStartCollect}
                disabled={startingCollect}
                className="mt-5 inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-accent text-white font-medium text-sm hover:opacity-90 disabled:opacity-50 transition-opacity shadow-lg shadow-accent/20"
              >
                {startingCollect ? <Loader2 size={16} className="animate-spin" /> : <RefreshCw size={16} />}
                立即开始首次采集
              </button>
            </>
          ) : (
            <>
              <p className="text-sm font-medium text-ink">当前筛选条件下暂无入榜项目</p>
              <p className="mt-1.5 text-xs text-muted">可以尝试将语言筛选切回「全部语言」、打开「包含资源合集」，或切换更大的 Top 数量。</p>
            </>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {items.map((item) => (
            <RepoCard
              key={item.repo.id}
              item={item}
              wide={wide}
              onToggleBookmark={onToggleBookmark}
              onOpenReadme={onOpenReadme}
            />
          ))}
          {loading && (
            <div className="flex items-center justify-center py-2 text-xs text-muted gap-1.5">
              <Loader2 size={12} className="animate-spin" /> 正在同步最新榜单…
            </div>
          )}
        </div>
      )}
    </section>
  );
}
