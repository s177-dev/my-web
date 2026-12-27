import type {
  AppSettings,
  BoardKind,
  BoardResponse,
  BookmarkItem,
  CollectionProgress,
  DomainsConfigFile,
  GrowthPeriod,
  OverviewResponse,
  ReadmeResponse,
  RepoRecord,
  ScopeKey,
  SettingsUpdateInput,
} from '../../shared/types';

export interface BoardQuery {
  scope: ScopeKey;
  kind: BoardKind;
  period: GrowthPeriod;
  date?: string | null;
  limit?: number;
  includeResource?: boolean;
  language?: string | null;
  sortByDailyAvg?: boolean;
}

export interface StatusPayload {
  progress: CollectionProgress;
  ai: { running: boolean; total: number; done: number; failed: number; lastError: string | null; startedAt: string | null };
  recentRuns: { id: number; startedAt: string; finishedAt: string | null; status: string; message: string }[];
}

export interface DataProvider {
  readonly mode: 'api' | 'static';
  getOverview(): Promise<OverviewResponse>;
  getBoard(query: BoardQuery): Promise<BoardResponse>;
  getStatus(): Promise<StatusPayload>;
  startCollect(): Promise<{ started: boolean; message: string; progress: CollectionProgress }>;
  getBookmarks(): Promise<{ items: BookmarkItem[] }>;
  addBookmark(repoId: number, note?: string): Promise<{ ok: boolean }>;
  removeBookmark(repoId: number): Promise<{ ok: boolean }>;
  updateBookmarkNote(repoId: number, note: string): Promise<{ ok: boolean }>;
  getReadme(repoId: number): Promise<ReadmeResponse>;
  getSettings(): Promise<AppSettings>;
  updateSettings(input: SettingsUpdateInput): Promise<AppSettings>;
  testGithub(token?: string): Promise<{ ok: boolean; message: string }>;
  testLlm(input: { baseUrl?: string; apiKey?: string; model?: string }): Promise<{ ok: boolean; message: string }>;
  fetchModels(input: { baseUrl?: string; apiKey?: string }): Promise<{ ok: boolean; models?: string[]; message: string }>;
  summarizeRepos(repoIds: number[]): Promise<{ success: number; failed: number; message: string }>;
  getDomainsConfig(): Promise<DomainsConfigFile>;
  saveDomainsConfig(config: DomainsConfigFile): Promise<{ ok: boolean; message: string; overview: OverviewResponse }>;
  reloadDomainsConfig(): Promise<{ ok: boolean; message: string; overview: OverviewResponse }>;
}

async function requestJson<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...options,
    headers: {
      ...(options?.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options?.headers || {}),
    },
  });
  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    // ignore non-json
  }
  if (!res.ok) {
    const msg = data && typeof data === 'object' && 'message' in data ? String((data as { message: unknown }).message) : `请求失败 (HTTP ${res.status})`;
    throw new Error(msg);
  }
  return data as T;
}

class ApiDataProvider implements DataProvider {
  readonly mode: 'api' | 'static' = 'api';

  getOverview() {
    return requestJson<OverviewResponse>('/api/overview');
  }

  getBoard(q: BoardQuery) {
    const params = new URLSearchParams({
      scope: q.scope,
      kind: q.kind,
      period: q.period,
      limit: String(q.limit || 50),
    });
    if (q.date) params.set('date', q.date);
    if (q.includeResource) params.set('includeResource', 'true');
    if (q.language && q.language !== 'all') params.set('language', q.language);
    if (q.sortByDailyAvg) params.set('sortByDailyAvg', 'true');
    return requestJson<BoardResponse>(`/api/board?${params.toString()}`);
  }

  getStatus() {
    return requestJson<StatusPayload>('/api/status');
  }

  startCollect() {
    return requestJson<{ started: boolean; message: string; progress: CollectionProgress }>('/api/collect', {
      method: 'POST',
      body: '{}',
    });
  }

  getBookmarks() {
    return requestJson<{ items: BookmarkItem[] }>('/api/bookmarks');
  }

  addBookmark(repoId: number, note?: string) {
    return requestJson<{ ok: boolean }>('/api/bookmarks', { method: 'POST', body: JSON.stringify({ repoId, note }) });
  }

  removeBookmark(repoId: number) {
    return requestJson<{ ok: boolean }>(`/api/bookmarks/${repoId}`, { method: 'DELETE' });
  }

  updateBookmarkNote(repoId: number, note: string) {
    return requestJson<{ ok: boolean }>(`/api/bookmarks/${repoId}`, { method: 'PATCH', body: JSON.stringify({ note }) });
  }

  getReadme(repoId: number) {
    return requestJson<ReadmeResponse>(`/api/readme/${repoId}`);
  }

  getSettings() {
    return requestJson<AppSettings>('/api/settings');
  }

  updateSettings(input: SettingsUpdateInput) {
    return requestJson<AppSettings>('/api/settings', { method: 'PUT', body: JSON.stringify(input) });
  }

  testGithub(token?: string) {
    return requestJson<{ ok: boolean; message: string }>('/api/settings/test-github', {
      method: 'POST',
      body: JSON.stringify({ token }),
    });
  }

  testLlm(input: { baseUrl?: string; apiKey?: string; model?: string }) {
    return requestJson<{ ok: boolean; message: string }>('/api/settings/test-llm', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  fetchModels(input: { baseUrl?: string; apiKey?: string }) {
    return requestJson<{ ok: boolean; models?: string[]; message: string }>('/api/settings/fetch-models', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  summarizeRepos(repoIds: number[]) {
    return requestJson<{ success: number; failed: number; message: string }>('/api/ai/summarize', {
      method: 'POST',
      body: JSON.stringify({ repoIds }),
    });
  }

  getDomainsConfig() {
    return requestJson<DomainsConfigFile>('/api/domains/config');
  }

  saveDomainsConfig(config: DomainsConfigFile) {
    return requestJson<{ ok: boolean; message: string; overview: OverviewResponse }>('/api/domains/config', {
      method: 'PUT',
      body: JSON.stringify(config),
    });
  }

  reloadDomainsConfig() {
    return requestJson<{ ok: boolean; message: string; overview: OverviewResponse }>('/api/domains/reload', {
      method: 'POST',
      body: '{}',
    });
  }
}

/**
 * 静态托管模式（方案 1：GitHub Actions 导出 JSON + GitHub Pages / Vercel）
 * 收藏夹存 localStorage，榜单读预生成 JSON。
 */
const STATIC_BOOKMARK_KEY = 'gsr-static-bookmarks-v1';

function loadStaticBookmarks(): { repo: RepoRecord; note: string; createdAt: string }[] {
  try {
    return JSON.parse(localStorage.getItem(STATIC_BOOKMARK_KEY) || '[]');
  } catch {
    return [];
  }
}

function saveStaticBookmarks(items: { repo: RepoRecord; note: string; createdAt: string }[]) {
  localStorage.setItem(STATIC_BOOKMARK_KEY, JSON.stringify(items));
}

class StaticDataProvider implements DataProvider {
  readonly mode: 'api' | 'static' = 'static';

  private manifestCache: { generatedAt: string; overview: OverviewResponse } | null = null;
  private repoMap = new Map<number, RepoRecord>();

  async getOverview(): Promise<OverviewResponse> {
    if (this.manifestCache) return this.manifestCache.overview;
    const res = await fetch(`data/manifest.json?t=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) throw new Error('静态榜单数据尚未生成（data/manifest.json 不存在）');
    const manifest = (await res.json()) as { generatedAt: string; overview: OverviewResponse };
    this.manifestCache = manifest;
    return manifest.overview;
  }

  async getBoard(q: BoardQuery): Promise<BoardResponse> {
    const key = q.kind === 'stars' ? 'stars' : q.period === 'day' ? 'day' : q.period === 'week' ? 'week' : 'month';
    const url = q.date
      ? `data/history/${q.date}/${q.scope}.json`
      : `data/boards/${q.scope}.json`;
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) {
      throw new Error(`未找到 ${q.date || ''} ${q.scope} 的静态榜单数据文件`);
    }
    const payload = (await res.json()) as Record<string, BoardResponse>;
    const board = payload[key] || payload.day || payload.stars;
    if (!board) throw new Error('榜单数据为空');
    let items = board.items;
    for (const it of board.items) this.repoMap.set(it.repo.id, it.repo);
    if (!q.includeResource) items = items.filter((i) => !i.repo.isResource);
    if (q.language && q.language !== 'all') items = items.filter((i) => i.repo.language === q.language);
    items = items.slice(0, q.limit || 50).map((it, idx) => ({ ...it, rank: idx + 1 }));
    return {
      ...board,
      items,
      meta: {
        ...board.meta,
        fallbackNotice: q.date && key !== 'day' && key !== 'stars' ? '静态模式历史回看支持总榜与日增榜' : board.meta.fallbackNotice,
      },
    };
  }

  async getStatus(): Promise<StatusPayload> {
    const o = await this.getOverview();
    return {
      progress: {
        running: false,
        trigger: null,
        startedAt: null,
        finishedAt: o.lastCollectedAt,
        stage: '静态托管模式 · 由 GitHub Actions 每日定时更新',
        currentStep: 0,
        totalSteps: 0,
        percent: 0,
        fetchedRepos: 0,
        errors: [],
        summary: null,
        nextManualAllowedAt: null,
        tokenConfigured: false,
      },
      ai: { running: false, total: 0, done: 0, failed: 0, lastError: null, startedAt: null },
      recentRuns: [],
    };
  }

  async startCollect() {
    return {
      started: false,
      message: '当前为静态托管模式，采集由 GitHub Actions 每日自动执行。如需立即更新，请前往 GitHub 仓库的 Actions 页面手动运行 Daily Collect 工作流。',
      progress: (await this.getStatus()).progress,
    };
  }

  async getBookmarks() {
    const raw = loadStaticBookmarks();
    return {
      items: raw.map((b) => ({
        repo: b.repo,
        note: b.note,
        bookmarkedAt: b.createdAt,
        currentStars: b.repo.stars,
        deltaDay: null,
        deltaWeek: null,
        sparkline: [],
      })),
    };
  }

  async addBookmark(repoId: number, note = ''): Promise<{ ok: boolean }> {
    const repo = this.repoMap.get(repoId);
    if (!repo) throw new Error('未找到该项目的元数据，无法收藏');
    const list = loadStaticBookmarks().filter((b) => b.repo.id !== repoId);
    list.unshift({ repo, note, createdAt: new Date().toISOString() });
    saveStaticBookmarks(list);
    return { ok: true };
  }

  async removeBookmark(repoId: number) {
    saveStaticBookmarks(loadStaticBookmarks().filter((b) => b.repo.id !== repoId));
    return { ok: true };
  }

  async updateBookmarkNote(repoId: number, note: string) {
    const list = loadStaticBookmarks();
    const found = list.find((b) => b.repo.id === repoId);
    if (found) found.note = note;
    saveStaticBookmarks(list);
    return { ok: true };
  }

  async getReadme(repoId: number): Promise<ReadmeResponse> {
    const repo = this.repoMap.get(repoId) || loadStaticBookmarks().find((b) => b.repo.id === repoId)?.repo;
    if (!repo) throw new Error('未找到该仓库的地址信息');
    const branch = repo.defaultBranch || 'main';
    const url = `https://raw.githubusercontent.com/${repo.owner}/${repo.name}/${branch}/README.md`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`拉取 README 失败 (HTTP ${res.status})，可点击右上角前往 GitHub 查看`);
    return { markdown: await res.text(), sourceUrl: url, fromCache: false, cachedAt: new Date().toISOString() };
  }

  async getSettings(): Promise<AppSettings> {
    return {
      githubTokenConfigured: false,
      githubTokenMasked: '',
      llmBaseUrl: '',
      llmApiKeyConfigured: false,
      llmApiKeyMasked: '',
      llmModel: '',
      llmAutoGenerate: false,
      autoCollectOnStartup: false,
      dailyCronTime: '08:00',
      fetchProfile: 'balanced',
      timezone: 'Asia/Shanghai',
    };
  }

  async updateSettings(): Promise<AppSettings> {
    throw new Error('静态托管模式下设置保存在 GitHub 仓库 Secrets 与 Workflow 配置中');
  }

  async testGithub() {
    return { ok: false, message: '静态模式下 GitHub Token 请配置在 GitHub 仓库 Secrets 中' };
  }

  async testLlm() {
    return { ok: false, message: '静态模式下 LLM Key 请配置在 GitHub 仓库 Secrets 中（保护密钥安全）' };
  }

  async fetchModels(_input: { baseUrl?: string; apiKey?: string }) {
    return { ok: false, models: [] as string[], message: '静态托管模式下请直接在仓库配置中选择模型名称' };
  }

  async summarizeRepos() {
    return { success: 0, failed: 0, message: '静态模式下中文简介由 GitHub Actions 在采集后自动生成' };
  }

  async getDomainsConfig(): Promise<DomainsConfigFile> {
    throw new Error('静态模式下领域规则请直接修改仓库中的 config/domains.json');
  }

  async saveDomainsConfig(_config: DomainsConfigFile): Promise<{ ok: boolean; message: string; overview: OverviewResponse }> {
    throw new Error('静态模式下请直接修改并提交 config/domains.json');
  }

  async reloadDomainsConfig(): Promise<{ ok: boolean; message: string; overview: OverviewResponse }> {
    throw new Error('静态模式下请重新部署工作流以加载最新规则');
  }
}

export const dataProvider: DataProvider =
  import.meta.env.VITE_DATA_MODE === 'static' ? new StaticDataProvider() : new ApiDataProvider();

// 静态模式辅助：导出供前端直接缓存收藏仓库对象
export function saveStaticBookmarkRepo(repo: RepoRecord) {
  const list = loadStaticBookmarks();
  if (!list.some((b) => b.repo.id === repo.id)) {
    list.unshift({ repo, note: '', createdAt: new Date().toISOString() });
    saveStaticBookmarks(list);
  }
}

export function loadStaticBookmarkIds(): Set<number> {
  return new Set(loadStaticBookmarks().map((b) => b.repo.id));
}
