import { useEffect, useState } from 'react';
import { Braces, Layers, Loader2, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import type { DomainRule, DomainsConfigFile, OverviewResponse } from '../../shared/types';
import { dataProvider } from '../services/dataProvider';

interface DomainsEditorModalProps {
  onClose: () => void;
  onSaved: (overview: OverviewResponse, message: string) => void;
}

const parseList = (s: string) =>
  s
    .split(/[\n,，]+/)
    .map((x) => x.trim())
    .filter(Boolean);

export function DomainsEditorModal({ onClose, onSaved }: DomainsEditorModalProps) {
  const [config, setConfig] = useState<DomainsConfigFile | null>(null);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [mode, setMode] = useState<'visual' | 'json'>('visual');
  const [jsonText, setJsonText] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // 表单文本缓冲，避免输入逗号/换行被即时解析吞字符
  const [hotText, setHotText] = useState('');
  const [topicText, setTopicText] = useState('');
  const [kwText, setKwText] = useState('');
  const [excludeKwText, setExcludeKwText] = useState('');
  const [whiteText, setWhiteText] = useState('');
  const [blackText, setBlackText] = useState('');

  useEffect(() => {
    dataProvider
      .getDomainsConfig()
      .then((c) => {
        setConfig(c);
        setJsonText(JSON.stringify(c, null, 2));
        setWhiteText((c.globalRules.whitelistRepos || []).join(', '));
        setBlackText((c.globalRules.blacklistRepos || []).join(', '));
        const first = c.domains[0];
        if (first) syncDomainTexts(first);
      })
      .catch((err) => setError((err as Error).message))
      .finally(() => setLoading(false));
  }, []);

  const syncDomainTexts = (d: DomainRule) => {
    setHotText(d.hotQueries.join('\n'));
    setTopicText(d.matchTopics.join(', '));
    setKwText(d.matchKeywords.join(', '));
    setExcludeKwText((d.excludeKeywords || []).join(', '));
  };

  const flushCurrentDomainToConfig = (base: DomainsConfigFile, idx: number): DomainsConfigFile => {
    const next: DomainsConfigFile = JSON.parse(JSON.stringify(base));
    const d = next.domains[idx];
    if (d && mode === 'visual') {
      d.hotQueries = parseList(hotText);
      d.matchTopics = parseList(topicText).map((t) => t.toLowerCase());
      d.matchKeywords = parseList(kwText).map((k) => k.toLowerCase());
      d.excludeKeywords = parseList(excludeKwText).map((k) => k.toLowerCase());
      next.globalRules.whitelistRepos = parseList(whiteText);
      next.globalRules.blacklistRepos = parseList(blackText);
    }
    return next;
  };

  const handleSelectDomain = (idx: number) => {
    if (!config) return;
    const merged = flushCurrentDomainToConfig(config, selectedIdx);
    setConfig(merged);
    setSelectedIdx(idx);
    const d = merged.domains[idx];
    if (d) syncDomainTexts(d);
    setError(null);
  };

  const updateCurrentDomain = (patch: Partial<DomainRule>) => {
    if (!config) return;
    const next = { ...config, domains: config.domains.map((d, i) => (i === selectedIdx ? { ...d, ...patch } : d)) };
    setConfig(next);
  };

  const handleAddDomain = () => {
    if (!config) return;
    const merged = flushCurrentDomainToConfig(config, selectedIdx);
    const id = `custom_${Date.now().toString(36)}`;
    const newD: DomainRule = {
      id,
      name: '新领域',
      icon: '📦',
      enabled: true,
      hotQueries: ['topic:open-source'],
      matchTopics: [],
      matchKeywords: [],
    };
    merged.domains.push(newD);
    setConfig(merged);
    setSelectedIdx(merged.domains.length - 1);
    syncDomainTexts(newD);
    setJsonText(JSON.stringify(merged, null, 2));
  };

  const handleRemoveDomain = () => {
    if (!config) return;
    const d = config.domains[selectedIdx];
    if (!d) return;
    if (!window.confirm(`确定删除领域「${d.name}」吗？删除并保存后，总榜和左侧导航将不再显示该领域。`)) return;
    const merged = flushCurrentDomainToConfig(config, selectedIdx);
    merged.domains = merged.domains.filter((_, i) => i !== selectedIdx);
    const nextIdx = Math.max(0, selectedIdx - 1);
    setConfig(merged);
    setSelectedIdx(nextIdx);
    if (merged.domains[nextIdx]) syncDomainTexts(merged.domains[nextIdx]);
  };

  const switchMode = (nextMode: 'visual' | 'json') => {
    if (nextMode === mode) return;
    if (nextMode === 'json' && config) {
      const merged = flushCurrentDomainToConfig(config, selectedIdx);
      setConfig(merged);
      setJsonText(JSON.stringify(merged, null, 2));
      setError(null);
    } else if (nextMode === 'visual') {
      try {
        const parsed = JSON.parse(jsonText) as DomainsConfigFile;
        setConfig(parsed);
        const idx = Math.min(selectedIdx, parsed.domains.length - 1);
        setSelectedIdx(Math.max(0, idx));
        if (parsed.domains[Math.max(0, idx)]) syncDomainTexts(parsed.domains[Math.max(0, idx)]);
        setWhiteText((parsed.globalRules.whitelistRepos || []).join(', '));
        setBlackText((parsed.globalRules.blacklistRepos || []).join(', '));
        setError(null);
      } catch (err) {
        setError(`JSON 格式有误，无法切换回可视化模式：${(err as Error).message}`);
        return;
      }
    }
    setMode(nextMode);
  };

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    try {
      let finalConfig: DomainsConfigFile;
      if (mode === 'json') {
        finalConfig = JSON.parse(jsonText) as DomainsConfigFile;
      } else {
        if (!config) throw new Error('配置未加载');
        finalConfig = flushCurrentDomainToConfig(config, selectedIdx);
      }
      const res = await dataProvider.saveDomainsConfig(finalConfig);
      onSaved(res.overview, res.message);
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const current = config?.domains[selectedIdx];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />
      <div className="relative z-10 w-full max-w-[980px] h-[88vh] bg-panel border border-line rounded-2xl shadow-2xl flex flex-col overflow-hidden">
        <div className="px-6 py-4 border-b border-line flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Layers size={19} className="text-accent" />
            <div>
              <h3 className="font-bold text-base text-ink">领域规则与抓取配置</h3>
              <p className="text-[11px] text-muted">对应文件 config/domains.json · 保存后立即对本地库存重新分类，无需重抓</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <div className="flex rounded-lg bg-elevated p-0.5 border border-line">
              <button
                type="button"
                onClick={() => switchMode('visual')}
                className={`px-3 py-1 rounded-md text-xs font-medium ${mode === 'visual' ? 'bg-panel text-ink shadow-sm' : 'text-muted'}`}
              >
                可视化编辑
              </button>
              <button
                type="button"
                onClick={() => switchMode('json')}
                className={`px-3 py-1 rounded-md text-xs font-medium flex items-center gap-1 ${mode === 'json' ? 'bg-panel text-ink shadow-sm' : 'text-muted'}`}
              >
                <Braces size={12} /> JSON 源码
              </button>
            </div>
            <button onClick={onClose} className="p-1.5 rounded-lg text-muted hover:text-ink hover:bg-elevated" type="button">
              <X size={18} />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-hidden flex flex-col">
          {loading ? (
            <div className="flex-1 flex items-center justify-center text-muted gap-2">
              <Loader2 size={20} className="animate-spin" /> 正在加载领域配置…
            </div>
          ) : mode === 'json' ? (
            <textarea
              value={jsonText}
              onChange={(e) => setJsonText(e.target.value)}
              spellCheck={false}
              className="flex-1 w-full p-5 bg-surface text-ink font-mono text-xs leading-relaxed focus:outline-none resize-none"
            />
          ) : (
            <div className="flex-1 flex flex-col md:flex-row overflow-hidden">
              {/* 左：领域列表 */}
              <div className="md:w-56 border-b md:border-b-0 md:border-r border-line bg-surface/50 flex flex-col max-h-44 md:max-h-none overflow-y-auto shrink-0">
                <div className="p-2 space-y-1 flex-1">
                  {config?.domains.map((d, i) => (
                    <div
                      key={d.id}
                      onClick={() => handleSelectDomain(i)}
                      className={`flex items-center justify-between px-3 py-2 rounded-lg cursor-pointer transition-colors ${
                        i === selectedIdx ? 'bg-accent/15 text-accent' : 'text-ink hover:bg-elevated'
                      }`}
                    >
                      <span className="text-xs font-medium truncate">
                        {d.icon} {d.name}
                      </span>
                      <input
                        type="checkbox"
                        checked={d.enabled}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => {
                          const next = { ...config, domains: config.domains.map((x, j) => (j === i ? { ...x, enabled: e.target.checked } : x)) };
                          setConfig(next);
                        }}
                        title="启用/停用该领域（停用后不显示且不进总榜）"
                        className="accent-[#58a6ff] ml-2 shrink-0"
                      />
                    </div>
                  ))}
                </div>
                <div className="p-2 border-t border-line">
                  <button
                    type="button"
                    onClick={handleAddDomain}
                    className="w-full py-1.5 rounded-lg border border-dashed border-line text-xs text-muted hover:text-accent hover:border-accent flex items-center justify-center gap-1"
                  >
                    <Plus size={13} /> 新增自定义领域
                  </button>
                </div>
              </div>

              {/* 右：当前领域编辑 */}
              <div className="flex-1 overflow-y-auto p-5 space-y-4">
                {current ? (
                  <>
                    <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                      <div className="sm:col-span-2">
                        <label className="block text-xs text-muted mb-1">领域显示名称</label>
                        <input
                          type="text"
                          value={current.name}
                          onChange={(e) => updateCurrentDomain({ name: e.target.value })}
                          className="w-full px-3 py-2 rounded-lg bg-surface border border-line text-sm text-ink focus:outline-none focus:border-accent"
                        />
                      </div>
                      <div>
                        <label className="block text-xs text-muted mb-1">图标 Emoji</label>
                        <input
                          type="text"
                          value={current.icon}
                          onChange={(e) => updateCurrentDomain({ icon: e.target.value })}
                          className="w-full px-3 py-2 rounded-lg bg-surface border border-line text-sm text-ink text-center focus:outline-none focus:border-accent"
                        />
                      </div>
                      <div>
                        <label className="block text-xs text-muted mb-1">领域 ID（英文标识）</label>
                        <input
                          type="text"
                          value={current.id}
                          disabled
                          className="w-full px-3 py-2 rounded-lg bg-elevated border border-line text-xs text-muted font-mono"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-ink mb-1">热门池定向查询槽位（每行一个，建议 2 个低重叠宽查询）</label>
                      <p className="text-[11px] text-muted mb-1.5">例如 <code>topic:llm</code> 或 <code>topic:game-engine</code>。程序会自动追加总 Star 门槛与排除 fork/归档条件。</p>
                      <textarea
                        value={hotText}
                        onChange={(e) => setHotText(e.target.value)}
                        rows={2}
                        className="w-full px-3 py-2 rounded-lg bg-surface border border-line text-xs font-mono text-ink focus:outline-none focus:border-accent"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-ink mb-1">精准 Topics 匹配列表（逗号分隔，权重最高）</label>
                      <textarea
                        value={topicText}
                        onChange={(e) => setTopicText(e.target.value)}
                        rows={4}
                        className="w-full px-3 py-2 rounded-lg bg-surface border border-line text-xs font-mono text-ink focus:outline-none focus:border-accent"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-ink mb-1">补充关键词匹配（匹配仓库名与描述，自动词边界防误伤，逗号分隔）</label>
                      <textarea
                        value={kwText}
                        onChange={(e) => setKwText(e.target.value)}
                        rows={3}
                        className="w-full px-3 py-2 rounded-lg bg-surface border border-line text-xs text-ink focus:outline-none focus:border-accent"
                      />
                    </div>

                    <div>
                      <label className="block text-xs text-muted mb-1">排除关键词（可选：命中后即使关键词匹配也不归入此领域）</label>
                      <input
                        type="text"
                        value={excludeKwText}
                        onChange={(e) => setExcludeKwText(e.target.value)}
                        placeholder="例如：tutorial, beginner"
                        className="w-full px-3 py-2 rounded-lg bg-surface border border-line text-xs text-ink focus:outline-none focus:border-accent"
                      />
                    </div>

                    <div className="pt-3 border-t border-line space-y-3">
                      <h4 className="text-xs font-semibold text-ink">全局过滤与白/黑名单（保存后对本领域和全局同时生效）</h4>
                      <div className="flex flex-wrap gap-4 text-xs text-ink">
                        {(
                          [
                            { k: 'filterResourceRepos', label: '默认过滤资源合集' },
                            { k: 'excludeForks', label: '排除 fork 仓库' },
                            { k: 'excludeArchived', label: '排除已归档仓库' },
                          ] as const
                        ).map((opt) => (
                          <label key={opt.k} className="flex items-center gap-2 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={config.globalRules[opt.k]}
                              onChange={(e) =>
                                setConfig({
                                  ...config,
                                  globalRules: { ...config.globalRules, [opt.k]: e.target.checked },
                                })
                              }
                              className="accent-[#58a6ff] w-3.5 h-3.5"
                            />
                            {opt.label}
                          </label>
                        ))}
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-[11px] text-gain mb-1">白名单仓库（即使命中资源过滤也保留，逗号分隔）</label>
                          <input
                            type="text"
                            value={whiteText}
                            onChange={(e) => setWhiteText(e.target.value)}
                            placeholder="如 owner/repo, owner/repo2"
                            className="w-full px-3 py-2 rounded-lg bg-surface border border-line text-xs text-ink focus:outline-none focus:border-accent"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-red-400 mb-1">黑名单仓库（永不入库展示，逗号分隔）</label>
                          <input
                            type="text"
                            value={blackText}
                            onChange={(e) => setBlackText(e.target.value)}
                            placeholder="如 owner/repo"
                            className="w-full px-3 py-2 rounded-lg bg-surface border border-line text-xs text-ink focus:outline-none focus:border-accent"
                          />
                        </div>
                      </div>
                    </div>

                    <div className="pt-2 flex justify-end">
                      <button
                        type="button"
                        onClick={handleRemoveDomain}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs text-red-400 hover:bg-red-500/10 border border-red-500/20"
                      >
                        <Trash2 size={13} /> 删除当前领域
                      </button>
                    </div>
                  </>
                ) : (
                  <p className="text-sm text-muted">请新增一个领域以开始编辑。</p>
                )}
              </div>
            </div>
          )}
        </div>

        {error && (
          <div className="px-6 py-2.5 bg-red-500/10 text-red-400 text-xs border-t border-red-500/20">{error}</div>
        )}

        <div className="px-6 py-3.5 border-t border-line flex items-center justify-between bg-surface/60">
          <button
            type="button"
            onClick={async () => {
              setError(null);
              try {
                const res = await dataProvider.reloadDomainsConfig();
                onSaved(res.overview, res.message);
                onClose();
              } catch (err) {
                setError((err as Error).message);
              }
            }}
            className="text-xs text-muted hover:text-accent flex items-center gap-1.5"
          >
            <RefreshCw size={13} /> 从磁盘 domains.json 重载
          </button>
          <div className="flex items-center gap-3">
            <button type="button" onClick={onClose} className="px-4 py-2 rounded-lg text-xs text-muted hover:text-ink hover:bg-elevated">
              取消
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={saving || loading}
              className="px-5 py-2 rounded-lg bg-accent text-white text-xs font-semibold hover:opacity-90 flex items-center gap-2 disabled:opacity-60"
            >
              {saving && <Loader2 size={13} className="animate-spin" />}
              保存并重新分类
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
