import type {
  CollectionProgress,
  DomainsConfigFile,
} from '../shared/types';
import { AppDatabase, type RepoUpsertInput } from '../db/database';
import { classifyRepo, isBlacklistedRepo } from './classifier';
import { getActiveFetchProfile, loadDomainsConfig } from './config';
import { addDays } from './rankings';
import { GithubClient, GithubRateLimitError, type SearchRepoItem } from './githubClient';
import { settingsManager, type SettingsManager } from './settings';
import { formatDateInTimezone } from './dateUtils';
import type { AiSummaryService } from './aiSummary';

export interface CollectionManagerDeps {
  db: AppDatabase;
  client: GithubClient;
  settings?: SettingsManager;
  aiService?: AiSummaryService;
  loadConfig?: () => DomainsConfigFile;
  onProgress?: (p: CollectionProgress) => void;
}

export interface RunCollectOptions {
  trigger: CollectionProgress['trigger'];
  force?: boolean;
  maxPagesOverride?: number; // 测试或轻量验证时限制每个查询的最大页数
  profileOverride?: string;
  skipAi?: boolean;
}

export class CollectionManager {
  private db: AppDatabase;
  private client: GithubClient;
  private settings: SettingsManager;
  private aiService?: AiSummaryService;
  private loadConfig: () => DomainsConfigFile;
  private onProgress?: (p: CollectionProgress) => void;

  private lastManualStartAt: number;
  private progress: CollectionProgress;

  constructor(deps: CollectionManagerDeps) {
    this.db = deps.db;
    this.client = deps.client;
    this.settings = deps.settings || settingsManager;
    this.aiService = deps.aiService;
    this.loadConfig = deps.loadConfig || (() => loadDomainsConfig());
    this.onProgress = deps.onProgress;

    const savedManual = Number(this.db.getMeta('last_manual_collection_at') || '0');
    this.lastManualStartAt = Number.isFinite(savedManual) ? savedManual : 0;

    this.progress = {
      running: false,
      trigger: null,
      startedAt: null,
      finishedAt: null,
      stage: '尚未开始采集',
      currentStep: 0,
      totalSteps: 0,
      percent: 0,
      fetchedRepos: 0,
      errors: [],
      summary: null,
      nextManualAllowedAt: null,
      tokenConfigured: this.client.hasToken(),
    };
  }

  private cooldownMs(): number {
    return this.client.hasToken() ? 2 * 60 * 1000 : 10 * 60 * 1000;
  }

  private computeNextManualAllowedAt(): string | null {
    const next = this.lastManualStartAt + this.cooldownMs();
    return next > Date.now() ? new Date(next).toISOString() : null;
  }

  getProgress(): CollectionProgress {
    return {
      ...this.progress,
      nextManualAllowedAt: this.computeNextManualAllowedAt(),
      tokenConfigured: this.client.hasToken(),
      errors: [...this.progress.errors],
    };
  }

  private patchProgress(patch: Partial<CollectionProgress>): void {
    this.progress = { ...this.progress, ...patch };
    this.onProgress?.(this.getProgress());
  }

  private pushError(msg: string): void {
    const trimmed = msg.length > 220 ? msg.slice(0, 220) + '…' : msg;
    const next = [...this.progress.errors, trimmed];
    this.patchProgress({ errors: next.slice(-15) });
  }

  /** 手动触发（受冷却与运行中互斥保护，立即返回不阻塞） */
  triggerManual(): { started: boolean; message: string; progress: CollectionProgress } {
    if (this.progress.running) {
      return { started: false, message: '已有采集任务正在后台运行中，无需重复点击。', progress: this.getProgress() };
    }
    const nextAllowed = this.computeNextManualAllowedAt();
    if (nextAllowed) {
      const mins = Math.max(1, Math.ceil((new Date(nextAllowed).getTime() - Date.now()) / 60000));
      return {
        started: false,
        message: `手动全量刷新冷却中（还需约 ${mins} 分钟）。频繁抓取容易触发 GitHub 限流，可配置 Token 缩短冷却至 2 分钟。`,
        progress: this.getProgress(),
      };
    }

    this.lastManualStartAt = Date.now();
    this.db.setMeta('last_manual_collection_at', String(this.lastManualStartAt));
    void this.run({ trigger: 'manual' }).catch((err) => {
      console.error('[collector] 手动采集异常终止:', err);
    });
    return {
      started: true,
      message: '已开始后台采集！页面可正常浏览，已抓完的领域会分阶段自动更新。',
      progress: this.getProgress(),
    };
  }

  async run(opts: RunCollectOptions): Promise<{ success: boolean; summary: string; totalRepos: number; snapshotDate: string }> {
    if (this.progress.running) {
      throw new Error('已有采集任务正在运行，无法并发执行。');
    }

    const startedIso = new Date().toISOString();
    this.patchProgress({
      running: true,
      trigger: opts.trigger,
      startedAt: startedIso,
      finishedAt: null,
      stage: '正在连接 GitHub 并检查 API 额度…',
      currentStep: 0,
      totalSteps: 100,
      percent: 1,
      fetchedRepos: 0,
      errors: [],
      summary: null,
    });

    const config = this.loadConfig();
    const globalRules = config.globalRules;
    const profile = getActiveFetchProfile(config, opts.profileOverride || this.settings.getFetchProfileOverride() || undefined);
    const tz = this.settings.getTimezone();
    let snapshotDate = formatDateInTimezone(new Date(), tz);
    let coreRemaining = 60;

    try {
      const rateLimits = await this.client.getRateLimits();
      coreRemaining = rateLimits.core.remaining;
      // 用 GitHub 服务器时间校准“今天”与新星时间窗（防止本机时钟偏差导致搜索为空）
      snapshotDate = formatDateInTimezone(this.client.getReferenceNow(), tz);
    } catch (err) {
      this.pushError(`获取 /rate_limit 失败（继续尝试采集）：${(err as Error).message}`);
    }

    const enabledDomains = config.domains.filter((d) => d.enabled);
    const extraFlags = `${globalRules.excludeForks ? ' fork:false' : ''}${globalRules.excludeArchived ? ' archived:false' : ''}`;
    const hotPages = opts.maxPagesOverride !== undefined ? Math.min(profile.hotPagesPerQuery, opts.maxPagesOverride) : profile.hotPagesPerQuery;
    const risingPages = opts.maxPagesOverride !== undefined ? Math.min(profile.risingGlobalPages, opts.maxPagesOverride + 1) : profile.risingGlobalPages;
    const risingSince = addDays(snapshotDate, -profile.risingDays);

    // 构建热门池任务（按领域分组便于分阶段落库）
    interface HotTask {
      domainId: string;
      domainName: string;
      domainIcon: string;
      query: string;
      page: number;
    }
    const hotTasksByDomain: { domainId: string; domainName: string; domainIcon: string; tasks: HotTask[] }[] = [];
    let hotTaskCount = 0;
    for (const d of enabledDomains) {
      const tasks: HotTask[] = [];
      const queries = d.hotQueries.length > 0 ? d.hotQueries : [`topic:${d.id}`];
      for (const rawQ of queries) {
        const baseQ = rawQ.includes('stars:') ? rawQ : `${rawQ} stars:>=${profile.minHotStars}`;
        for (let p = 1; p <= hotPages; p++) {
          tasks.push({
            domainId: d.id,
            domainName: d.name,
            domainIcon: d.icon,
            query: `${baseQ}${extraFlags}`,
            page: p,
          });
        }
      }
      hotTaskCount += tasks.length;
      hotTasksByDomain.push({ domainId: d.id, domainName: d.name, domainIcon: d.icon, tasks });
    }

    const totalStepsEstimate = hotTaskCount + risingPages + 6 + 2;
    let currentStep = 0;

    interface CollectedEntry {
      item: SearchRepoItem;
      inRising: boolean;
    }
    const collected = new Map<number, CollectedEntry>();
    let abortedByQuota: string | null = null;

    const recordItems = (items: SearchRepoItem[], inRising: boolean) => {
      for (const item of items) {
        if (!item || typeof item.id !== 'number') continue;
        if (isBlacklistedRepo(item.full_name, globalRules)) continue;
        const existing = collected.get(item.id);
        if (existing) {
          existing.item = item; // 后查到的数据更新
          existing.inRising = existing.inRising || inRising;
        } else {
          collected.set(item.id, { item, inRising });
        }
      }
    };

    const flushCollectedToDb = () => {
      const nowIso = new Date().toISOString();
      const inputs: RepoUpsertInput[] = [];
      for (const { item, inRising } of collected.values()) {
        const topics = Array.isArray(item.topics) ? item.topics : [];
        const cls = classifyRepo(
          {
            name: item.name,
            fullName: item.full_name,
            description: item.description || '',
            topics,
            language: item.language,
            archived: item.archived,
            fork: item.fork,
          },
          config,
        );
        inputs.push({
          repo: {
            id: item.id,
            owner: item.owner?.login || item.full_name.split('/')[0],
            name: item.name,
            fullName: item.full_name,
            htmlUrl: item.html_url,
            description: item.description || '',
            summaryZh: null, // DB UPSERT 不会覆盖已有的 summary_zh
            language: item.language,
            topics,
            stars: item.stargazers_count,
            forks: item.forks_count,
            createdAt: item.created_at,
            pushedAt: item.pushed_at || item.updated_at,
            updatedAt: item.updated_at,
            defaultBranch: item.default_branch || 'main',
            archived: item.archived,
            fork: item.fork,
            ownerAvatar: item.owner?.avatar_url || '',
            domains: cls.domains,
            isResource: cls.isResource,
            matchedInRisingPool: inRising,
          },
          snapshotDate,
          recordedAt: nowIso,
        });
      }
      if (inputs.length > 0) {
        this.db.upsertReposWithSnapshots(inputs);
      }
      this.db.setMeta('last_collected_at', nowIso);
    };

    // ---------- 阶段 A：领域热门定向池（按领域分批落库，渐进式出榜） ----------
    for (let di = 0; di < hotTasksByDomain.length; di++) {
      if (abortedByQuota) break;
      const group = hotTasksByDomain[di];
      this.patchProgress({
        stage: `热门池采集：${group.domainIcon} ${group.domainName}（第 ${di + 1}/${hotTasksByDomain.length} 个领域）`,
        percent: Math.min(70, Math.round((currentStep / totalStepsEstimate) * 100)),
      });
      for (const task of group.tasks) {
        try {
          const res = await this.client.searchRepositories(task.query, task.page, 100, 'stars', 'desc');
          recordItems(res.items || [], false);
        } catch (err) {
          if (err instanceof GithubRateLimitError) {
            abortedByQuota = err.message;
            this.pushError(err.message);
            currentStep += 1;
            break;
          }
          this.pushError(`热门查询失败 [${task.query} 第${task.page}页]: ${(err as Error).message}`);
        }
        currentStep += 1;
        this.patchProgress({
          currentStep,
          fetchedRepos: collected.size,
          percent: Math.min(70, Math.round((currentStep / totalStepsEstimate) * 100)),
        });
      }
      // 每个领域抓完立即落库一次，让用户几十秒内就能看到部分真实榜单
      flushCollectedToDb();
    }

    // ---------- 阶段 B：全站新星统一大池 + 冷门领域新星补漏 ----------
    if (!abortedByQuota) {
      this.patchProgress({ stage: '新星池采集：正在抓取近 90 天全站高增黑马项目…' });
      const globalRisingQuery = `created:>=${risingSince} stars:>=${profile.minRisingStars}${extraFlags}`;
      const domainRisingIds = new Map<string, Set<number>>(enabledDomains.map((d) => [d.id, new Set<number>()]));

      const trackRisingDomainStats = (items: SearchRepoItem[]) => {
        for (const item of items) {
          const cls = classifyRepo(
            {
              name: item.name,
              fullName: item.full_name,
              description: item.description || '',
              topics: item.topics || [],
            },
            config,
          );
          for (const did of cls.domains) {
            domainRisingIds.get(did)?.add(item.id);
          }
        }
      };

      for (let page = 1; page <= risingPages; page++) {
        if (abortedByQuota) break;
        try {
          const res = await this.client.searchRepositories(globalRisingQuery, page, 100, 'stars', 'desc');
          const items = res.items || [];
          trackRisingDomainStats(items);
          recordItems(items, true);
          if (items.length < 100) {
            // 结果不足一页，无需再往后翻
            currentStep += risingPages - page + 1;
            break;
          }
        } catch (err) {
          if (err instanceof GithubRateLimitError) {
            abortedByQuota = err.message;
            this.pushError(err.message);
            break;
          }
          this.pushError(`全站新星第 ${page} 页抓取失败: ${(err as Error).message}`);
        }
        currentStep += 1;
        this.patchProgress({
          currentStep,
          fetchedRepos: collected.size,
          percent: Math.min(82, Math.round((currentStep / totalStepsEstimate) * 100)),
        });
      }

      // 冷门领域补漏
      if (!abortedByQuota) {
        const needFill = enabledDomains.filter((d) => (domainRisingIds.get(d.id)?.size || 0) < profile.minRisingPerDomain);
        if (needFill.length > 0) {
          this.patchProgress({ stage: `新星补漏：为 ${needFill.length} 个新星较少的领域定向补充…` });
          for (const d of needFill) {
            if (abortedByQuota) break;
            const firstQ = d.hotQueries[0] || `topic:${d.id}`;
            const fillQuery = `${firstQ} created:>=${risingSince} stars:>=${profile.minRisingStars}${extraFlags}`;
            try {
              const res = await this.client.searchRepositories(fillQuery, 1, 100, 'stars', 'desc');
              recordItems(res.items || [], true);
            } catch (err) {
              if (err instanceof GithubRateLimitError) {
                abortedByQuota = err.message;
                this.pushError(err.message);
                break;
              }
              this.pushError(`${d.name} 新星补漏失败: ${(err as Error).message}`);
            }
            currentStep += 1;
            this.patchProgress({
              currentStep,
              fetchedRepos: collected.size,
              percent: Math.min(86, Math.round((currentStep / totalStepsEstimate) * 100)),
            });
          }
        }
      }

      flushCollectedToDb();
    }

    // ---------- 阶段 C：收藏项目定点补刷（走 Core 额度保护） ----------
    const bookmarkIds = this.db.getBookmarkRepoIds();
    const missingBookmarkIds = bookmarkIds.filter((id) => !collected.has(id));
    let bookmarkRefreshed = 0;
    if (missingBookmarkIds.length > 0) {
      this.patchProgress({ stage: `正在补刷 ${missingBookmarkIds.length} 个未覆盖收藏项目的最新 Star…`, percent: 90 });
      // 预留 10 次 Core 额度给 README fallback，剩余最多使用当前 Core 剩余额度的 60%
      const maxCoreCalls = Math.max(0, Math.min(missingBookmarkIds.length, Math.floor((coreRemaining - 10) * 0.6)));
      const toRefresh = this.db.getReposByIds(missingBookmarkIds).slice(0, maxCoreCalls);
      for (const r of toRefresh) {
        try {
          const fresh = await this.client.fetchRepoCore(r.owner, r.name);
          this.db.updateRepoStars(r.id, fresh.stargazers_count, fresh.forks_count, snapshotDate, new Date().toISOString(), fresh.pushed_at);
          bookmarkRefreshed += 1;
        } catch (err) {
          if (err instanceof GithubRateLimitError) {
            this.pushError('Core 额度不足，剩余收藏项目顺延至下次刷新。');
            break;
          }
          this.pushError(`收藏项目 ${r.fullName} 刷新失败: ${(err as Error).message}`);
        }
      }
      if (missingBookmarkIds.length > bookmarkRefreshed) {
        this.pushError(`${missingBookmarkIds.length - bookmarkRefreshed} 个收藏项目因小时 Core 额度保护未刷新，稍后重试即可。`);
      }
    }

    // ---------- 收尾 ----------
    const finishedIso = new Date().toISOString();
    const totalInDbSnapshot = this.db.getStarsMapForDate(snapshotDate).size;
    const hasFatalQuota = Boolean(abortedByQuota);
    const status: 'success' | 'partial' | 'failed' =
      totalInDbSnapshot === 0 ? 'failed' : hasFatalQuota || this.progress.errors.length > 0 ? 'partial' : 'success';

    const elapsedSec = Math.max(1, Math.round((Date.now() - new Date(startedIso).getTime()) / 1000));
    const summary =
      status === 'failed'
        ? `采集失败：未能获取任何项目数据。请检查网络连接或 GitHub 限流状态。`
        : `${status === 'partial' ? '部分完成' : '采集完成'}：今日（${snapshotDate}）快照共覆盖 ${totalInDbSnapshot} 个项目，本次拉取 ${collected.size} 个、补刷收藏 ${bookmarkRefreshed} 个，耗时 ${elapsedSec} 秒。${hasFatalQuota ? '（因 GitHub 配额限制提前收尾，已保存已抓取部分）' : ''}`;

    if (status !== 'failed') {
      // 只有完整跑完一轮（或配额受限优雅收尾）才标记今日已采集，防止中途崩溃导致漏抓剩余领域
      this.db.setMeta('last_full_collection_date', snapshotDate);
    }

    const runId = this.db.startCollectionRun(opts.trigger || 'manual', snapshotDate, startedIso);
    this.db.finishCollectionRun(runId, status, {
      fetchedThisRun: collected.size,
      snapshotTotal: totalInDbSnapshot,
      bookmarksRefreshed: bookmarkRefreshed,
      elapsedSec,
      profile: profile,
    }, summary);

    this.patchProgress({
      running: false,
      finishedAt: finishedIso,
      stage: status === 'failed' ? '采集失败' : '采集完成',
      percent: status === 'failed' ? this.progress.percent : 100,
      currentStep: currentStep,
      fetchedRepos: collected.size,
      summary,
    });

    // 后台闲时自动生成 AI 中文简介（不阻塞采集返回）
    if (status !== 'failed' && !opts.skipAi && this.aiService) {
      try {
        this.aiService.startAutoBatch();
      } catch (err) {
        console.warn('[collector] 启动自动 AI 简介失败:', (err as Error).message);
      }
    }

    return { success: status !== 'failed', summary, totalRepos: totalInDbSnapshot, snapshotDate };
  }
}
