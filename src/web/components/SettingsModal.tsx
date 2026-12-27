import { useState } from 'react';
import { CheckCircle2, ExternalLink, KeyRound, Loader2, RefreshCw, Settings as SettingsIcon, X } from 'lucide-react';
import type { AppSettings, SettingsUpdateInput } from '../../shared/types';
import { dataProvider } from '../services/dataProvider';

interface SettingsModalProps {
  initial: AppSettings | null;
  onClose: () => void;
  onSaved: (s: AppSettings) => void;
}

export function SettingsModal({ initial, onClose, onSaved }: SettingsModalProps) {
  const [githubToken, setGithubToken] = useState('');
  const [clearGithubToken, setClearGithubToken] = useState(false);
  const [llmBaseUrl, setLlmBaseUrl] = useState(initial?.llmBaseUrl || 'https://api.deepseek.com/v1');
  const [llmApiKey, setLlmApiKey] = useState('');
  const [clearLlmKey, setClearLlmKey] = useState(false);
  const [llmModel, setLlmModel] = useState(initial?.llmModel || 'deepseek-chat');
  const [llmAutoGenerate, setLlmAutoGenerate] = useState(initial?.llmAutoGenerate ?? true);
  const [autoCollectOnStartup, setAutoCollectOnStartup] = useState(initial?.autoCollectOnStartup ?? true);
  const [dailyCronTime, setDailyCronTime] = useState(initial?.dailyCronTime || '08:00');
  const [fetchProfile, setFetchProfile] = useState(initial?.fetchProfile || 'balanced');

  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const [testingGh, setTestingGh] = useState(false);
  const [ghTestResult, setGhTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [testingLlm, setTestingLlm] = useState(false);
  const [llmTestResult, setLlmTestResult] = useState<{ ok: boolean; message: string } | null>(null);

  const [fetchedModels, setFetchedModels] = useState<string[]>([]);
  const [modelSelectMode, setModelSelectMode] = useState(false);
  const [fetchingModels, setFetchingModels] = useState(false);
  const [modelsFeedback, setModelsFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const runFetchModels = async () => {
    setFetchingModels(true);
    setModelsFeedback(null);
    try {
      const res = await dataProvider.fetchModels({
        baseUrl: llmBaseUrl.trim(),
        apiKey: llmApiKey.trim() || undefined,
      });
      if (res.ok && res.models && res.models.length > 0) {
        setFetchedModels(res.models);
        setModelSelectMode(true);
        setModelsFeedback({ ok: true, text: res.message });
      } else {
        setModelsFeedback({ ok: false, text: res.message });
      }
    } catch (err) {
      setModelsFeedback({ ok: false, text: (err as Error).message });
    } finally {
      setFetchingModels(false);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    setFeedback(null);
    try {
      const input: SettingsUpdateInput = {
        llmBaseUrl: llmBaseUrl.trim(),
        llmModel: llmModel.trim(),
        llmAutoGenerate,
        autoCollectOnStartup,
        dailyCronTime,
        fetchProfile,
      };
      if (clearGithubToken) input.clearGithubToken = true;
      else if (githubToken.trim()) input.githubToken = githubToken.trim();

      if (clearLlmKey) input.clearLlmApiKey = true;
      else if (llmApiKey.trim()) input.llmApiKey = llmApiKey.trim();

      const updated = await dataProvider.updateSettings(input);
      onSaved(updated);
      setFeedback({ ok: true, text: '设置已保存！定时器配置已即时更新。' });
      setGithubToken('');
      setLlmApiKey('');
      setClearGithubToken(false);
      setClearLlmKey(false);
      setTimeout(() => onClose(), 700);
    } catch (err) {
      setFeedback({ ok: false, text: (err as Error).message });
    } finally {
      setSaving(false);
    }
  };

  const runTestGh = async () => {
    setTestingGh(true);
    setGhTestResult(null);
    try {
      const res = await dataProvider.testGithub(githubToken.trim() || undefined);
      setGhTestResult(res);
    } catch (err) {
      setGhTestResult({ ok: false, message: (err as Error).message });
    } finally {
      setTestingGh(false);
    }
  };

  const runTestLlm = async () => {
    setTestingLlm(true);
    setLlmTestResult(null);
    try {
      const res = await dataProvider.testLlm({
        baseUrl: llmBaseUrl.trim(),
        apiKey: llmApiKey.trim() || undefined,
        model: llmModel.trim(),
      });
      setLlmTestResult(res);
    } catch (err) {
      setLlmTestResult({ ok: false, message: (err as Error).message });
    } finally {
      setTestingLlm(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />
      <div className="relative z-10 w-full max-w-[680px] max-h-[90vh] bg-panel border border-line rounded-2xl shadow-2xl flex flex-col overflow-hidden">
        <div className="px-6 py-4 border-b border-line flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <SettingsIcon size={19} className="text-accent" />
            <h3 className="font-bold text-base text-ink">应用设置</h3>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg text-muted hover:text-ink hover:bg-elevated" type="button">
            <X size={18} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {/* GitHub Token */}
          <section className="rounded-xl border border-line p-4 bg-surface/50 space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="font-semibold text-sm text-ink flex items-center gap-2">
                <KeyRound size={15} className="text-amber-400" /> GitHub Token（可选，推荐）
              </h4>
              <span className={`text-[11px] px-2 py-0.5 rounded-full ${initial?.githubTokenConfigured ? 'bg-gain/15 text-gain' : 'bg-amber-500/15 text-amber-400'}`}>
                {initial?.githubTokenConfigured ? '已启用高速模式' : '当前无 Token 限速模式'}
              </span>
            </div>
            <p className="text-xs text-muted leading-relaxed">
              只需读取公开仓库，<b className="text-ink/80">无需勾选任何权限 scope</b>。密钥仅保存在你本机 <code>data/settings.json</code> 中，不会上传。
              当前状态：{initial?.githubTokenMasked || '未配置'}
            </p>
            <div className="flex gap-2 flex-wrap sm:flex-nowrap">
              <input
                type="password"
                value={githubToken}
                onChange={(e) => {
                  setGithubToken(e.target.value);
                  setClearGithubToken(false);
                }}
                placeholder={initial?.githubTokenConfigured ? '留空表示保持当前 Token 不变' : '粘贴 ghp_... 或 github_pat_...'}
                className="flex-1 min-w-[200px] px-3 py-2 rounded-lg bg-panel border border-line text-sm text-ink focus:outline-none focus:border-accent"
              />
              <button
                type="button"
                onClick={runTestGh}
                disabled={testingGh}
                className="px-3 py-2 rounded-lg bg-elevated text-ink text-xs font-medium hover:bg-line flex items-center gap-1.5 disabled:opacity-60"
              >
                {testingGh && <Loader2 size={12} className="animate-spin" />}
                测试连接
              </button>
            </div>
            <div className="flex items-center justify-between text-xs">
              <a
                href="https://github.com/settings/tokens"
                target="_blank"
                rel="noreferrer"
                className="text-accent hover:underline inline-flex items-center gap-1"
              >
                去 GitHub 免费生成 Token <ExternalLink size={11} />
              </a>
              {initial?.githubTokenConfigured && (
                <button
                  type="button"
                  onClick={() => setClearGithubToken(!clearGithubToken)}
                  className={`text-xs ${clearGithubToken ? 'text-red-400 font-semibold' : 'text-muted hover:text-red-400'}`}
                >
                  {clearGithubToken ? '已标记清除（保存后生效）· 点击取消' : '清除已保存的 Token'}
                </button>
              )}
            </div>
            {ghTestResult && (
              <div className={`text-xs flex items-start gap-1.5 ${ghTestResult.ok ? 'text-gain' : 'text-red-400'}`}>
                {ghTestResult.ok && <CheckCircle2 size={14} className="shrink-0 mt-0.5" />}
                <span>{ghTestResult.message}</span>
              </div>
            )}
          </section>

          {/* AI 中文简介 */}
          <section className="rounded-xl border border-line p-4 bg-surface/50 space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="font-semibold text-sm text-ink">🤖 AI 中文一句话简介（OpenAI 兼容接口）</h4>
              <span className={`text-[11px] px-2 py-0.5 rounded-full ${initial?.llmApiKeyConfigured ? 'bg-gain/15 text-gain' : 'bg-elevated text-muted'}`}>
                {initial?.llmApiKeyConfigured ? '已配置 Key' : '未配置 Key（显示英文原文）'}
              </span>
            </div>
            <p className="text-xs text-muted leading-relaxed">
              支持 DeepSeek、Kimi、通义千问、智谱、OpenAI 或本地 Ollama（如 <code>http://localhost:11434/v1</code>）。配置后每日采集结束自动在后台为榜单头部项目生成中文简介并永久缓存。
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-muted mb-1">Base URL</label>
                <input
                  type="text"
                  value={llmBaseUrl}
                  onChange={(e) => setLlmBaseUrl(e.target.value)}
                  placeholder="https://api.deepseek.com/v1"
                  className="w-full px-3 py-2 rounded-lg bg-panel border border-line text-sm text-ink focus:outline-none focus:border-accent"
                />
              </div>
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs text-muted">模型名称 Model</label>
                  {fetchedModels.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setModelSelectMode((v) => !v)}
                      className="text-[11px] text-accent hover:underline"
                    >
                      {modelSelectMode ? '手动输入' : `从已拉取的 ${fetchedModels.length} 个模型中选择`}
                    </button>
                  )}
                </div>
                <div className="flex gap-1.5">
                  {modelSelectMode && fetchedModels.length > 0 ? (
                    <select
                      value={llmModel}
                      onChange={(e) => setLlmModel(e.target.value)}
                      className="flex-1 min-w-0 px-2.5 py-2 rounded-lg bg-panel border border-accent/50 text-xs text-ink font-mono focus:outline-none focus:border-accent"
                      title="从接口返回的可用模型中选择"
                    >
                      {!fetchedModels.includes(llmModel) && (
                        <option value={llmModel}>{llmModel || '(空)'}（当前填写）</option>
                      )}
                      {fetchedModels.map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      type="text"
                      value={llmModel}
                      onChange={(e) => setLlmModel(e.target.value)}
                      placeholder="点右侧获取模型，或手动填写"
                      className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-panel border border-line text-sm text-ink focus:outline-none focus:border-accent"
                    />
                  )}
                  <button
                    type="button"
                    onClick={runFetchModels}
                    disabled={fetchingModels}
                    title="调用 GET {Base URL}/models 拉取可用模型列表"
                    className="shrink-0 px-2.5 py-2 rounded-lg bg-accent/15 text-accent border border-accent/30 text-xs font-medium hover:bg-accent/25 flex items-center gap-1 disabled:opacity-60"
                  >
                    {fetchingModels ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />}
                    获取模型
                  </button>
                </div>
              </div>
            </div>
            {modelsFeedback && (
              <div className={`text-xs leading-relaxed ${modelsFeedback.ok ? 'text-gain' : 'text-red-400'}`}>
                {modelsFeedback.text}
                {modelsFeedback.ok && modelSelectMode && (
                  <span className="text-muted ml-1.5">（若当前模型不在列表中，请在右侧下拉框中直接点选）</span>
                )}
              </div>
            )}
            <div>
              <label className="block text-xs text-muted mb-1">API Key（{initial?.llmApiKeyMasked ? `当前：${initial.llmApiKeyMasked}` : '未设置'}）</label>
              <div className="flex gap-2">
                <input
                  type="password"
                  value={llmApiKey}
                  onChange={(e) => {
                    setLlmApiKey(e.target.value);
                    setClearLlmKey(false);
                  }}
                  placeholder="sk-..."
                  className="flex-1 px-3 py-2 rounded-lg bg-panel border border-line text-sm text-ink focus:outline-none focus:border-accent"
                />
                <button
                  type="button"
                  onClick={runTestLlm}
                  disabled={testingLlm}
                  className="px-3 py-2 rounded-lg bg-elevated text-ink text-xs font-medium hover:bg-line flex items-center gap-1.5 disabled:opacity-60"
                >
                  {testingLlm && <Loader2 size={12} className="animate-spin" />}
                  测试 LLM
                </button>
              </div>
              {initial?.llmApiKeyConfigured && (
                <button
                  type="button"
                  onClick={() => setClearLlmKey(!clearLlmKey)}
                  className={`mt-1.5 text-xs ${clearLlmKey ? 'text-red-400 font-semibold' : 'text-muted hover:text-red-400'}`}
                >
                  {clearLlmKey ? '已标记清除 LLM Key（保存后生效）· 点击取消' : '清除已保存的 LLM Key'}
                </button>
              )}
            </div>
            <label className="flex items-center gap-2.5 text-xs text-ink cursor-pointer select-none pt-1">
              <input
                type="checkbox"
                checked={llmAutoGenerate}
                onChange={(e) => setLlmAutoGenerate(e.target.checked)}
                className="accent-[#58a6ff] w-4 h-4"
              />
              每日采集完成后，后台闲时自动生成并缓存中文简介（不阻塞采集）
            </label>
            {llmTestResult && (
              <div className={`text-xs ${llmTestResult.ok ? 'text-gain' : 'text-red-400'}`}>{llmTestResult.message}</div>
            )}
          </section>

          {/* 定时与抓取档位 */}
          <section className="rounded-xl border border-line p-4 bg-surface/50 space-y-4">
            <h4 className="font-semibold text-sm text-ink">⏰ 定时采集与抓取策略</h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
              <div>
                <label className="block text-xs text-muted mb-1">每日自动采集时间（北京时间 Asia/Shanghai）</label>
                <input
                  type="time"
                  value={dailyCronTime}
                  onChange={(e) => setDailyCronTime(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-panel border border-line text-sm text-ink focus:outline-none focus:border-accent"
                />
              </div>
              <div className="pb-1">
                <label className="flex items-center gap-2.5 text-xs text-ink cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={autoCollectOnStartup}
                    onChange={(e) => setAutoCollectOnStartup(e.target.checked)}
                    className="accent-[#58a6ff] w-4 h-4"
                  />
                  开机/启动时自动补抓（今日未采集时）
                </label>
              </div>
            </div>

            <div>
              <label className="block text-xs text-muted mb-2">候选池抓取档位（下次采集生效）</label>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                {[
                  { key: 'light', title: '轻量快刷档', desc: '候选约 2 千个\n无 Token 约 2~3 分钟' },
                  { key: 'balanced', title: '均衡档 (推荐)', desc: '候选约 4~6 千个\n无 Token 约 5~8 分钟' },
                  { key: 'deep', title: '深度大池档', desc: '候选 1 万+ 个\n建议配合 Token 使用' },
                ].map((p) => (
                  <button
                    key={p.key}
                    type="button"
                    onClick={() => setFetchProfile(p.key)}
                    className={`text-left p-3 rounded-xl border transition-all ${
                      fetchProfile === p.key
                        ? 'border-accent bg-accent/10 ring-1 ring-accent/30'
                        : 'border-line bg-panel hover:border-muted'
                    }`}
                  >
                    <div className="text-xs font-semibold text-ink">{p.title}</div>
                    <div className="text-[11px] text-muted mt-1 whitespace-pre-line leading-relaxed">{p.desc}</div>
                  </button>
                ))}
              </div>
            </div>
          </section>

          {feedback && (
            <div className={`text-xs rounded-lg px-3 py-2.5 ${feedback.ok ? 'bg-gain/10 text-gain' : 'bg-red-500/10 text-red-400'}`}>
              {feedback.text}
            </div>
          )}
        </div>

        <div className="px-6 py-4 border-t border-line flex items-center justify-end gap-3 bg-surface/60">
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-lg text-xs font-medium text-muted hover:text-ink hover:bg-elevated">
            关闭
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={saving}
            className="px-5 py-2 rounded-lg bg-accent text-white text-xs font-semibold hover:opacity-90 flex items-center gap-2 disabled:opacity-60"
          >
            {saving && <Loader2 size={13} className="animate-spin" />}
            保存设置
          </button>
        </div>
      </div>
    </div>
  );
}
