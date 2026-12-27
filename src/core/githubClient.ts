export interface SearchRepoItem {
  id: number;
  name: string;
  full_name: string;
  html_url: string;
  description: string | null;
  language: string | null;
  topics?: string[];
  stargazers_count: number;
  forks_count: number;
  created_at: string;
  pushed_at: string;
  updated_at: string;
  default_branch: string;
  archived: boolean;
  fork: boolean;
  owner: {
    login: string;
    avatar_url: string;
  };
}

export interface SearchResponse {
  total_count: number;
  incomplete_results: boolean;
  items: SearchRepoItem[];
}

export interface RateLimitBucket {
  limit: number;
  remaining: number;
  reset: number; // unix seconds
  used: number;
}

export class GithubRateLimitError extends Error {
  resetAt: string;
  constructor(message: string, resetAt: string) {
    super(message);
    this.name = 'GithubRateLimitError';
    this.resetAt = resetAt;
  }
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export interface GithubClientOptions {
  getToken?: () => string;
  searchIntervalNoTokenMs?: number; // 默认 7000ms (~8.5次/分)
  searchIntervalTokenMs?: number; // 默认 2300ms (~26次/分)
  coreIntervalMs?: number; // 默认 220ms
  onRateLimitNotice?: (msg: string) => void;
  fetchImpl?: typeof fetch; // 便于测试注入
}

export class GithubClient {
  private getTokenFn: () => string;
  private searchIntervalNoTokenMs: number;
  private searchIntervalTokenMs: number;
  private coreIntervalMs: number;
  private onNotice?: (msg: string) => void;
  private fetchImpl: typeof fetch;

  private searchQueue: Promise<unknown> = Promise.resolve();
  private coreQueue: Promise<unknown> = Promise.resolve();
  private lastSearchAt = 0;
  private lastCoreAt = 0;

  private serverDateOffsetMs = 0; // githubServerNow - localNow
  private lastServerDateMs = 0;
  private lastServerDateLocalReceivedAt = 0;

  public tokenInvalidWarning: string | null = null;

  constructor(opts: GithubClientOptions = {}) {
    this.getTokenFn = opts.getToken || (() => '');
    this.searchIntervalNoTokenMs = opts.searchIntervalNoTokenMs ?? 7000;
    this.searchIntervalTokenMs = opts.searchIntervalTokenMs ?? 2300;
    this.coreIntervalMs = opts.coreIntervalMs ?? 220;
    this.onNotice = opts.onRateLimitNotice;
    this.fetchImpl = opts.fetchImpl || fetch;
  }

  hasToken(): boolean {
    return Boolean(this.getEffectiveToken());
  }

  private getToken(): string {
    try {
      return this.getTokenFn() || '';
    } catch {
      return '';
    }
  }

  private getEffectiveToken(): string {
    return this.tokenInvalidWarning ? '' : this.getToken().trim();
  }

  /** 基于 GitHub 响应头 Date 的世界时间（避免本机时钟不准导致 created:>= 搜空） */
  getReferenceNow(): Date {
    if (this.lastServerDateMs > 0) {
      return new Date(this.lastServerDateMs + (Date.now() - this.lastServerDateLocalReceivedAt));
    }
    return new Date();
  }

  private recordServerDate(headers: Headers): void {
    const dateStr = headers.get('date');
    if (!dateStr) return;
    const ms = Date.parse(dateStr);
    if (!Number.isNaN(ms)) {
      this.lastServerDateMs = ms;
      this.lastServerDateLocalReceivedAt = Date.now();
      this.serverDateOffsetMs = ms - Date.now();
    }
  }

  private buildHeaders(raw = false): Record<string, string> {
    const headers: Record<string, string> = {
      Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'github-star-rankings-local-app',
    };
    const token = this.getEffectiveToken();
    if (token) headers.Authorization = `Bearer ${token}`;
    return headers;
  }

  private enqueue<T>(kind: 'search' | 'core', task: () => Promise<T>): Promise<T> {
    const queue = kind === 'search' ? this.searchQueue : this.coreQueue;
    const next = queue.then(async () => {
      const now = Date.now();
      let minInterval: number;
      if (kind === 'search') {
        minInterval = this.getEffectiveToken()
          ? this.searchIntervalTokenMs
          : this.searchIntervalNoTokenMs;
        // 加 ±400ms 抖动，避免固定节奏撞 GitHub 滑动窗口
        minInterval += Math.floor(Math.random() * 800) - 400;
      } else {
        minInterval = this.getEffectiveToken() ? this.coreIntervalMs : 1500;
      }
      const lastAt = kind === 'search' ? this.lastSearchAt : this.lastCoreAt;
      const wait = Math.max(0, lastAt + minInterval - now);
      if (wait > 0) await sleep(wait);
      if (kind === 'search') this.lastSearchAt = Date.now();
      else this.lastCoreAt = Date.now();
      return task();
    });
    // 队列永不因单次失败而卡死
    if (kind === 'search') {
      this.searchQueue = next.catch(() => undefined);
    } else {
      this.coreQueue = next.catch(() => undefined);
    }
    return next;
  }

  private async request<T>(
    kind: 'search' | 'core',
    url: string,
    opts: { raw?: boolean; maxRetries?: number; timeoutMs?: number } = {},
  ): Promise<T> {
    const maxRetries = opts.maxRetries ?? 3;
    const timeoutMs = opts.timeoutMs ?? 30000;
    let attempt = 0;

    while (true) {
      attempt += 1;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      let res: Response;
      try {
        res = await this.fetchImpl(url, {
          method: 'GET',
          headers: this.buildHeaders(opts.raw),
          signal: controller.signal,
        });
      } catch (err) {
        clearTimeout(timer);
        if (attempt > maxRetries) {
          throw new Error(`GitHub 网络请求失败（重试 ${maxRetries} 次后放弃）: ${(err as Error).message}`);
        }
        const backoff = Math.min(20000, 2000 * Math.pow(2, attempt - 1));
        await sleep(backoff);
        continue;
      }
      clearTimeout(timer);
      this.recordServerDate(res.headers);

      // Token 无效：降级无 Token 重发
      if (res.status === 401) {
        const token = this.getEffectiveToken();
        if (token) {
          this.tokenInvalidWarning = 'GitHub Token 无效 (401)，已自动降级为无 Token 模式运行。请到设置页检查或清除 Token。';
          this.onNotice?.(this.tokenInvalidWarning);
          continue; // 下一次循环 getEffectiveToken() 将返回空
        }
        throw new Error('GitHub 返回 401 未授权，请检查 Token 是否有效。');
      }

      if (res.status === 403 || res.status === 429) {
        const remaining = res.headers.get('x-ratelimit-remaining');
        const resetHeader = res.headers.get('x-ratelimit-reset');
        const retryAfter = res.headers.get('retry-after');
        let bodyText = '';
        try {
          bodyText = await res.text();
        } catch {
          bodyText = '';
        }

        const serverNow = this.lastServerDateMs || Date.now();
        let waitMs = 60_000;
        let hardRateLimit = false;

        if (remaining === '0' && resetHeader) {
          hardRateLimit = true;
          waitMs = Math.max(1000, Number(resetHeader) * 1000 - serverNow + 3000);
        } else if (retryAfter) {
          waitMs = Number(retryAfter) * 1000 + 1500;
        } else if (bodyText.toLowerCase().includes('secondary rate limit') || bodyText.toLowerCase().includes('abuse')) {
          waitMs = 65_000;
        }

        // 若需要等待超过 8 分钟（典型是无 Token Core 60次/小时耗尽），直接抛出额度错误而不是无限挂起
        if (waitMs > 8 * 60_000) {
          const resetIso = new Date(serverNow + waitMs).toISOString();
          throw new GithubRateLimitError(
            `GitHub API 速率额度已耗尽，预计 ${Math.ceil(waitMs / 60000)} 分钟后恢复。建议到「设置」中填入免费 GitHub Token 提升额度。`,
            resetIso,
          );
        }

        if (attempt > maxRetries) {
          throw new GithubRateLimitError(
            `GitHub 限流重试次数已用尽（HTTP ${res.status}）: ${bodyText.slice(0, 140)}`,
            new Date(serverNow + waitMs).toISOString(),
          );
        }

        this.onNotice?.(`触发 GitHub 限流 (HTTP ${res.status})，等待 ${Math.round(waitMs / 1000)} 秒后自动重试…`);
        await sleep(waitMs);
        continue;
      }

      if (res.status >= 500) {
        if (attempt > maxRetries) {
          throw new Error(`GitHub 服务器错误 (HTTP ${res.status})`);
        }
        await sleep(2000 * attempt);
        continue;
      }

      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error(`GitHub API 请求失败 (HTTP ${res.status}): ${text.slice(0, 200)}`);
      }

      if (opts.raw) {
        return (await res.text()) as unknown as T;
      }
      return (await res.json()) as T;
    }
  }

  /** GET /rate_limit 本身不消耗 rate limit 配额 */
  async getRateLimits(): Promise<{ search: RateLimitBucket; core: RateLimitBucket }> {
    const data = await this.request<{ resources: { search: RateLimitBucket; core: RateLimitBucket } }>(
      'core',
      'https://api.github.com/rate_limit',
      { maxRetries: 2 },
    );
    return data.resources;
  }

  async searchRepositories(
    query: string,
    page = 1,
    perPage = 100,
    sort = 'stars',
    order = 'desc',
  ): Promise<SearchResponse> {
    return this.enqueue('search', async () => {
      const params = new URLSearchParams({
        q: query,
        page: String(page),
        per_page: String(Math.min(100, Math.max(1, perPage))),
        sort,
        order,
      });
      return this.request<SearchResponse>('search', `https://api.github.com/search/repositories?${params.toString()}`, {
        maxRetries: 3,
      });
    });
  }

  async fetchRepoCore(owner: string, name: string): Promise<SearchRepoItem> {
    return this.enqueue('core', async () => {
      return this.request<SearchRepoItem>(
        'core',
        `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`,
      );
    });
  }

  /**
   * 拉取 README Markdown：优先走 raw.githubusercontent.com（不占 API 配额、无需 Token），
   * 失败时回退官方 /readme API（自动定位 README 文件并返回原文）。
   */
  async fetchReadmeMarkdown(owner: string, name: string, defaultBranch = 'main'): Promise<{ markdown: string; sourceUrl: string }> {
    const branchPath = defaultBranch.split('/').map(encodeURIComponent).join('/');
    const baseRaw = `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/${branchPath}`;
    const candidates = [`${baseRaw}/README.md`, `${baseRaw}/readme.md`];

    for (const url of candidates) {
      try {
        const res = await this.fetchImpl(url, {
          headers: { 'User-Agent': 'github-star-rankings-local-app' },
          signal: AbortSignal.timeout(12000),
        });
        if (res.ok) {
          const text = await res.text();
          if (text && text.trim().length > 0) {
            return { markdown: text, sourceUrl: url };
          }
        }
      } catch {
        // 网络异常时继续尝试下一路径
      }
    }

    // 回退到官方 Contents README API（raw accept 头直接返回 Markdown 原文）
    const apiUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/readme`;
    const markdown = await this.request<string>('core', apiUrl, { raw: true, maxRetries: 1 });
    return { markdown, sourceUrl: `https://github.com/${owner}/${name}#readme` };
  }

  /** 测试 Token 连通性与真实额度，返回摘要信息 */
  async testConnection(tokenOverride?: string): Promise<{ ok: boolean; message: string }> {
    const token = tokenOverride !== undefined ? tokenOverride.trim() : this.getEffectiveToken();
    const headers: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'github-star-rankings-local-app',
    };
    if (token) headers.Authorization = `Bearer ${token}`;
    try {
      const res = await this.fetchImpl('https://api.github.com/rate_limit', { headers });
      if (!res.ok) {
        return { ok: false, message: `连接失败：HTTP ${res.status}` };
      }
      const data = (await res.json()) as { rate: { limit: number; remaining: number }; resources: { search: { limit: number; remaining: number } } };
      const mode = token ? '已认证 (Token)' : '未认证 (无 Token)';
      return {
        ok: true,
        message: `${mode} 连接正常 · 搜索额度 ${data.resources.search.limit}/分钟（剩余 ${data.resources.search.remaining}）· Core 额度 ${data.rate.limit}/小时（剩余 ${data.rate.remaining}）`,
      };
    } catch (err) {
      return { ok: false, message: `网络连接异常：${(err as Error).message}` };
    }
  }
}
