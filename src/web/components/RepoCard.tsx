import React from 'react';
import { ExternalLink, FileText, Star } from 'lucide-react';
import type { RankItem, RepoRecord } from '../../shared/types';
import { formatFullNumber, formatNumber, languageColor, timeAgo } from '../utils/format';
import { Sparkline } from './Sparkline';

interface RepoCardProps {
  item: RankItem;
  onToggleBookmark: (item: RankItem) => void;
  onOpenReadme: (repo: RepoRecord) => void;
  wide?: boolean;
  footerSlot?: React.ReactNode;
  extraMetrics?: { label: string; value: number | null }[];
}

function RankBadge({ rank }: { rank: number }) {
  if (rank === 1) {
    return (
      <span className="inline-flex items-center justify-center w-7 h-7 rounded-lg bg-gradient-to-br from-amber-300 to-amber-500 text-black font-bold text-sm shadow-sm shrink-0">
        1
      </span>
    );
  }
  if (rank === 2) {
    return (
      <span className="inline-flex items-center justify-center w-7 h-7 rounded-lg bg-gradient-to-br from-slate-200 to-slate-400 text-slate-900 font-bold text-sm shadow-sm shrink-0">
        2
      </span>
    );
  }
  if (rank === 3) {
    return (
      <span className="inline-flex items-center justify-center w-7 h-7 rounded-lg bg-gradient-to-br from-orange-300 to-amber-600 text-black font-bold text-sm shadow-sm shrink-0">
        3
      </span>
    );
  }
  return <span className="inline-flex items-center justify-center w-7 h-7 text-muted font-mono text-xs shrink-0">{rank}</span>;
}

export function RepoCard({ item, onToggleBookmark, onOpenReadme, wide = false, footerSlot, extraMetrics }: RepoCardProps) {
  const { repo } = item;
  const delta = item.delta;
  const deltaColor =
    delta === null ? '' : delta > 0 ? 'text-gain' : delta < 0 ? 'text-red-400' : 'text-muted';

  return (
    <div
      className={`group relative rounded-xl border border-line bg-panel hover:border-accent/45 hover:bg-elevated/20 transition-all duration-150 ${
        wide ? 'p-4 px-5' : 'p-4'
      }`}
    >
      <div className={`flex gap-3 ${wide ? 'items-center' : 'items-start'}`}>
        {/* 左：排名 + 主体 */}
        <div className="flex items-start gap-2.5 min-w-0 flex-1">
          <div className="pt-0.5">
            <RankBadge rank={item.rank} />
          </div>

          <img
            src={repo.ownerAvatar}
            alt={repo.owner}
            loading="lazy"
            className="w-9 h-9 rounded-lg bg-elevated border border-line/50 shrink-0 hidden sm:block"
            onError={(e) => {
              (e.target as HTMLImageElement).style.display = 'none';
            }}
          />

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 flex-wrap">
              <a
                href={repo.htmlUrl}
                target="_blank"
                rel="noreferrer"
                onClick={(e) => e.stopPropagation()}
                className="font-semibold text-[15px] text-ink hover:text-accent transition-colors truncate max-w-full inline-flex items-center gap-1"
                title={`${repo.fullName}（在 GitHub 打开）`}
              >
                <span className="truncate">{repo.fullName}</span>
                <ExternalLink size={12} className="opacity-0 group-hover:opacity-60 shrink-0 transition-opacity" />
              </a>
              {repo.isResource && (
                <span className="px-1.5 py-0.5 text-[10px] rounded bg-purple-500/15 text-purple-400 border border-purple-500/20">
                  资源合集
                </span>
              )}
              {repo.archived && (
                <span className="px-1.5 py-0.5 text-[10px] rounded bg-amber-500/15 text-amber-400 border border-amber-500/20">
                  已归档
                </span>
              )}
            </div>

            {/* 中文 AI 简介 */}
            {repo.summaryZh && (
              <p className="mt-1.5 text-[13px] text-ink/95 leading-relaxed">
                <span className="inline-flex items-center px-1.5 py-0 text-[10px] font-medium rounded bg-violet-500/15 text-violet-400 border border-violet-500/25 mr-1.5 align-middle">
                  AI
                </span>
                <span className="align-middle">{repo.summaryZh}</span>
              </p>
            )}

            {/* 英文原描述（点击打开 README） */}
            <p
              onClick={() => onOpenReadme(repo)}
              title="点击内嵌查看 README"
              className={`mt-1 text-xs leading-relaxed line-clamp-2 cursor-pointer ${
                repo.summaryZh ? 'text-muted/80' : 'text-muted hover:text-ink/80'
              } transition-colors`}
            >
              {repo.description || '暂无项目描述（点击查看 README）'}
            </p>
          </div>
        </div>

        {/* 右：星标收藏 + Star 指标 + 走势图 */}
        <div className={`flex items-center gap-3 shrink-0 ${wide ? 'w-auto' : ''}`}>
          <button
            type="button"
            onClick={() => onToggleBookmark(item)}
            title={item.isBookmarked ? '取消收藏' : '加入我的关注'}
            className={`p-1.5 rounded-lg border transition-all ${
              item.isBookmarked
                ? 'text-amber-400 border-amber-400/30 bg-amber-400/10 hover:bg-amber-400/20'
                : 'text-muted border-transparent hover:text-amber-300 hover:bg-elevated'
            }`}
          >
            <Star size={16} fill={item.isBookmarked ? 'currentColor' : 'none'} />
          </button>

          {wide && (
            <div className="hidden md:block">
              <Sparkline data={item.sparkline} width={120} height={32} />
            </div>
          )}

          <div className="text-right min-w-[92px]">
            <div className="flex items-center justify-end gap-1 text-ink" title={`总 Star：${formatFullNumber(item.stars)}`}>
              <Star size={13} className="text-amber-400" fill="currentColor" />
              <span className="font-mono font-bold text-[15px]">{formatNumber(item.stars)}</span>
            </div>

            <div className="mt-0.5 text-xs flex items-center justify-end gap-1 whitespace-nowrap">
              {item.isNewRisingFallback ? (
                <span className="text-sky-400 font-medium" title="近 90 天新建的高星项目（新星过渡模式）">
                  新星池
                </span>
              ) : delta !== null ? (
                <>
                  <span className={`font-mono font-semibold ${deltaColor}`} title={`精确增量：${formatFullNumber(delta)}`}>
                    {delta > 0 ? `+${formatNumber(delta)}` : formatNumber(delta)}
                  </span>
                  <span className="text-muted text-[10px]">{item.periodLabel}</span>
                </>
              ) : (
                <span className="text-muted/80 text-[10px]">总 Star</span>
              )}
            </div>

            {extraMetrics && extraMetrics.length > 0 && (
              <div className="mt-1 flex items-center justify-end gap-2 text-[10px] text-muted">
                {extraMetrics.map((m) => (
                  <span key={m.label}>
                    {m.label}{' '}
                    <b className={m.value && m.value > 0 ? 'text-gain font-mono' : 'text-ink/80 font-mono'}>
                      {m.value !== null && m.value !== undefined ? (m.value > 0 ? `+${formatNumber(m.value)}` : formatNumber(m.value)) : '—'}
                    </b>
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 底部标签与元信息 */}
      <div className="mt-3 pt-2.5 border-t border-line/60 flex items-center justify-between flex-wrap gap-2 text-[11px] text-muted">
        <div className="flex items-center gap-2.5 flex-wrap min-w-0">
          {repo.language && (
            <span className="inline-flex items-center gap-1.5 text-ink/80">
              <span className="w-2.5 h-2.5 rounded-full inline-block" style={{ backgroundColor: languageColor(repo.language) }} />
              {repo.language}
            </span>
          )}
          {repo.topics.slice(0, wide ? 5 : 3).map((t) => (
            <span key={t} className="px-1.5 py-0.5 rounded-md bg-accent/10 text-accent/90 text-[10px] font-medium">
              {t}
            </span>
          ))}
          {repo.topics.length > (wide ? 5 : 3) && (
            <span className="text-[10px] text-muted/70" title={repo.topics.join(', ')}>
              +{repo.topics.length - (wide ? 5 : 3)}
            </span>
          )}
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <span title={`最近代码推送：${repo.pushedAt}`}>代码更新 {timeAgo(repo.pushedAt)}</span>
          {!wide && (
            <span className="hidden md:block opacity-80">
              <Sparkline data={item.sparkline} width={76} height={20} />
            </span>
          )}
          <button
            type="button"
            onClick={() => onOpenReadme(repo)}
            className="inline-flex items-center gap-1 text-accent hover:underline font-medium"
          >
            <FileText size={12} />
            README
          </button>
        </div>
      </div>

      {footerSlot && <div className="mt-2.5">{footerSlot}</div>}
    </div>
  );
}
