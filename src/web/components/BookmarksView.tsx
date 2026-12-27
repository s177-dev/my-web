import { useEffect, useMemo, useState } from 'react';
import { Loader2, Search, Sparkles, Star, Trash2 } from 'lucide-react';
import type { BookmarkItem, RankItem, RepoRecord } from '../../shared/types';
import { dataProvider } from '../services/dataProvider';
import { formatDateTime } from '../utils/format';
import { RepoCard } from './RepoCard';

interface BookmarksViewProps {
  refreshKey: number;
  onToggleBookmark: (repo: RepoRecord) => Promise<void>;
  onOpenReadme: (repo: RepoRecord) => void;
  onToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
  staticMode?: boolean;
}

export function BookmarksView({ refreshKey, onToggleBookmark, onOpenReadme, onToast, staticMode }: BookmarksViewProps) {
  const [items, setItems] = useState<BookmarkItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [keyword, setKeyword] = useState('');
  const [sortBy, setSortBy] = useState<'time' | 'day' | 'week'>('time');
  const [notes, setNotes] = useState<Record<number, string>>({});
  const [aiLoading, setAiLoading] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    dataProvider
      .getBookmarks()
      .then((res) => {
        if (cancelled) return;
        setItems(res.items);
        const map: Record<number, string> = {};
        for (const it of res.items) map[it.repo.id] = it.note || '';
        setNotes(map);
      })
      .catch((err) => onToast((err as Error).message, 'error'))
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [refreshKey]);

  const filtered = useMemo(() => {
    const kw = keyword.trim().toLowerCase();
    let list = items.filter((it) => {
      if (!kw) return true;
      return (
        it.repo.fullName.toLowerCase().includes(kw) ||
        (it.repo.description || '').toLowerCase().includes(kw) ||
        (it.repo.summaryZh || '').toLowerCase().includes(kw) ||
        (notes[it.repo.id] || '').toLowerCase().includes(kw)
      );
    });
    if (sortBy === 'day') {
      list = [...list].sort((a, b) => (b.deltaDay ?? -1e9) - (a.deltaDay ?? -1e9));
    } else if (sortBy === 'week') {
      list = [...list].sort((a, b) => (b.deltaWeek ?? -1e9) - (a.deltaWeek ?? -1e9));
    }
    return list;
  }, [items, keyword, sortBy, notes]);

  const handleSaveNote = async (repoId: number) => {
    try {
      await dataProvider.updateBookmarkNote(repoId, notes[repoId] || '');
      onToast('备注已保存', 'success');
    } catch (err) {
      onToast((err as Error).message, 'error');
    }
  };

  const handleAiSummarize = async () => {
    if (items.length === 0) return;
    setAiLoading(true);
    try {
      const res = await dataProvider.summarizeRepos(items.map((i) => i.repo.id));
      onToast(res.message, res.success > 0 ? 'success' : 'info');
      if (res.success > 0) {
        const refreshed = await dataProvider.getBookmarks();
        setItems(refreshed.items);
      }
    } catch (err) {
      onToast((err as Error).message, 'error');
    } finally {
      setAiLoading(false);
    }
  };

  return (
    <section className="rounded-2xl border border-line bg-surface/60 p-4 sm:p-5">
      <div className="flex items-center justify-between flex-wrap gap-3 mb-5">
        <div className="flex items-center gap-3">
          <span className="w-10 h-10 rounded-xl bg-amber-400/15 text-amber-400 flex items-center justify-center">
            <Star size={20} fill="currentColor" />
          </span>
          <div>
            <h2 className="text-lg font-bold text-ink">我的关注（收藏夹）</h2>
            <p className="text-xs text-muted mt-0.5">跨天追踪你星标的项目，即使掉出候选池每日也会定点刷新 Star</p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={handleAiSummarize}
            disabled={aiLoading || items.length === 0}
            className="px-3 py-2 rounded-lg bg-violet-500/15 text-violet-300 border border-violet-500/25 text-xs font-medium hover:bg-violet-500/25 flex items-center gap-1.5 disabled:opacity-50"
          >
            {aiLoading ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}
            为收藏生成中文简介
          </button>
        </div>
      </div>

      {/* 筛选与排序 */}
      <div className="flex items-center gap-3 flex-wrap mb-4">
        <div className="relative flex-1 min-w-[200px] max-w-md">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
          <input
            type="text"
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder="搜索仓库名、简介或备注…"
            className="w-full pl-9 pr-3 py-2 rounded-lg bg-panel border border-line text-xs text-ink focus:outline-none focus:border-accent"
          />
        </div>
        <div className="flex items-center p-0.5 rounded-lg bg-panel border border-line text-xs">
          {(
            [
              { k: 'time', label: '按收藏时间' },
              { k: 'day', label: '按日增排序' },
              { k: 'week', label: '按周增排序' },
            ] as const
          ).map((o) => (
            <button
              key={o.k}
              type="button"
              onClick={() => setSortBy(o.k)}
              className={`px-3 py-1.5 rounded-md font-medium transition-colors ${
                sortBy === o.k ? 'bg-accent text-white' : 'text-muted hover:text-ink'
              }`}
            >
              {o.label}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <div className="py-16 flex items-center justify-center text-muted gap-2 text-sm">
          <Loader2 size={18} className="animate-spin" /> 正在加载收藏列表…
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-xl border border-dashed border-line py-16 text-center">
          <Star size={32} className="text-muted/50 mx-auto mb-3" />
          <p className="text-sm font-medium text-ink">{items.length === 0 ? '你的关注列表还是空的' : '没有匹配的收藏项目'}</p>
          <p className="text-xs text-muted mt-1.5">在任意榜单卡片右上角点亮星标 ★，即可把感兴趣的项目加入这里持续追踪。</p>
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map((b, idx) => {
            const rankItem: RankItem = {
              rank: idx + 1,
              repo: b.repo,
              stars: b.currentStars,
              delta: null,
              daysDiff: null,
              dailyAvgDelta: null,
              periodLabel: '',
              sparkline: b.sparkline,
              isBookmarked: true,
            };
            return (
              <RepoCard
                key={b.repo.id}
                item={rankItem}
                wide
                extraMetrics={[
                  { label: '日增', value: b.deltaDay },
                  { label: '近7天', value: b.deltaWeek },
                ]}
                onToggleBookmark={async () => {
                  await onToggleBookmark(b.repo);
                  setItems((prev) => prev.filter((x) => x.repo.id !== b.repo.id));
                }}
                onOpenReadme={onOpenReadme}
                footerSlot={
                  <div className="flex items-center justify-between gap-3 flex-wrap bg-surface/70 rounded-lg px-3 py-2 border border-line/60">
                    <div className="flex items-center gap-2 flex-1 min-w-[220px]">
                      <span className="text-[11px] text-muted shrink-0">我的备注：</span>
                      <input
                        type="text"
                        value={notes[b.repo.id] ?? ''}
                        onChange={(e) => setNotes((prev) => ({ ...prev, [b.repo.id]: e.target.value }))}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') void handleSaveNote(b.repo.id);
                        }}
                        placeholder="记录一下为什么收藏它…（回车保存）"
                        className="flex-1 bg-transparent text-xs text-ink focus:outline-none placeholder:text-muted/60"
                      />
                    </div>
                    <div className="flex items-center gap-3 text-[11px] text-muted shrink-0">
                      <span>收藏于 {formatDateTime(b.bookmarkedAt)}</span>
                      <button
                        type="button"
                        onClick={() => void handleSaveNote(b.repo.id)}
                        className="text-accent hover:underline font-medium"
                      >
                        保存备注
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await onToggleBookmark(b.repo);
                          setItems((prev) => prev.filter((x) => x.repo.id !== b.repo.id));
                        }}
                        className="text-red-400/80 hover:text-red-400 flex items-center gap-1"
                        title="取消收藏"
                      >
                        <Trash2 size={12} /> 移除
                      </button>
                    </div>
                  </div>
                }
              />
            );
          })}
        </div>
      )}
    </section>
  );
}
