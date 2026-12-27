import { useEffect, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeRaw from 'rehype-raw';
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize';
import rehypeHighlight from 'rehype-highlight';

// 在默认安全白名单基础上允许 video/controls 与必要的对齐属性，坚决拦截 script/事件属性/javascript 协议
const sanitizeSchema = {
  ...defaultSchema,
  tagNames: [...(defaultSchema.tagNames || []), 'video', 'source', 'picture'],
  attributes: {
    ...defaultSchema.attributes,
    video: ['controls', 'src', 'poster', 'width', 'height', 'muted', 'autoplay', 'loop', 'playsInline'],
    source: ['src', 'srcSet', 'type', 'media'],
  },
};
import { AlertCircle, ExternalLink, FileText, Loader2, RefreshCw, X } from 'lucide-react';
import type { ReadmeResponse, RepoRecord } from '../../shared/types';
import { dataProvider } from '../services/dataProvider';

interface ReadmeDrawerProps {
  repo: RepoRecord | null;
  onClose: () => void;
}

export function ReadmeDrawer({ repo, onClose }: ReadmeDrawerProps) {
  const [data, setData] = useState<ReadmeResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    if (!repo) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setData(null);

    dataProvider
      .getReadme(repo.id)
      .then((res) => {
        if (!cancelled) setData(res);
      })
      .catch((err) => {
        if (!cancelled) setError((err as Error).message || '加载失败');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [repo?.id, reloadKey]);

  useEffect(() => {
    if (!repo) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [repo, onClose]);

  if (!repo) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div className="absolute inset-0 bg-black/55 backdrop-blur-[2px]" onClick={onClose} />
      <div className="relative z-10 w-full sm:w-[760px] max-w-[94vw] h-full bg-panel border-l border-line shadow-2xl flex flex-col">
        {/* 头部 */}
        <div className="px-5 py-4 border-b border-line flex items-center justify-between gap-3 bg-surface/60">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-accent/15 text-accent flex items-center justify-center shrink-0">
              <FileText size={18} />
            </div>
            <div className="min-w-0">
              <h3 className="font-semibold text-[15px] text-ink truncate">{repo.fullName}</h3>
              <p className="text-[11px] text-muted">
                README 预览 {data?.fromCache ? '· 本地缓存（24小时内有效）' : ''}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setReloadKey((k) => k + 1)}
              className="p-2 rounded-lg text-muted hover:text-ink hover:bg-elevated transition-colors"
              title="重新加载"
            >
              <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
            </button>
            <a
              href={repo.htmlUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-accent text-white text-xs font-medium hover:opacity-90"
            >
              GitHub
              <ExternalLink size={12} />
            </a>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-lg text-muted hover:text-ink hover:bg-elevated transition-colors"
              title="关闭 (Esc)"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* 内容区 */}
        <div className="flex-1 overflow-y-auto px-6 py-5">
          {loading && (
            <div className="flex flex-col items-center justify-center py-24 text-muted gap-3">
              <Loader2 size={28} className="animate-spin text-accent" />
              <p className="text-sm">正在拉取并渲染 README（优先直连 raw 源，不占 API 额度）…</p>
            </div>
          )}

          {!loading && error && (
            <div className="rounded-xl border border-red-500/25 bg-red-500/5 p-5 text-center">
              <AlertCircle size={28} className="text-red-400 mx-auto mb-3" />
              <p className="text-sm text-ink font-medium">README 加载失败</p>
              <p className="text-xs text-muted mt-2 leading-relaxed max-w-md mx-auto">{error}</p>
              <div className="mt-4 flex items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => setReloadKey((k) => k + 1)}
                  className="px-3.5 py-1.5 rounded-lg bg-elevated text-ink text-xs font-medium hover:bg-line"
                >
                  重试
                </button>
                <a
                  href={`${repo.htmlUrl}#readme`}
                  target="_blank"
                  rel="noreferrer"
                  className="px-3.5 py-1.5 rounded-lg bg-accent text-white text-xs font-medium hover:opacity-90"
                >
                  前往 GitHub 查看
                </a>
              </div>
            </div>
          )}

          {!loading && !error && data && (
            <article className="markdown-body">
              <ReactMarkdown
                remarkPlugins={[remarkGfm]}
                rehypePlugins={[rehypeRaw, [rehypeSanitize, sanitizeSchema], rehypeHighlight]}
                components={{
                  a: ({ href, children }) => (
                    <a href={href} target="_blank" rel="noreferrer">
                      {children}
                    </a>
                  ),
                  img: ({ src, alt }) => {
                    let finalSrc = typeof src === 'string' ? src : '';
                    // 兜底：若仍是相对路径（如未经过后端改写的静态模式），拼到 GitHub raw 根目录
                    if (finalSrc && !/^(https?:|data:|\/\/)/i.test(finalSrc)) {
                      const cleaned = finalSrc.replace(/^\.\//, '').replace(/^\//, '');
                      finalSrc = `https://raw.githubusercontent.com/${repo.owner}/${repo.name}/${repo.defaultBranch || 'main'}/${cleaned}`;
                    }
                    return <img src={finalSrc} alt={alt || ''} loading="lazy" />;
                  },
                }}
              >
                {data.markdown}
              </ReactMarkdown>
            </article>
          )}
        </div>
      </div>
    </div>
  );
}
