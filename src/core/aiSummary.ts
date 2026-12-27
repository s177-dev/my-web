import type { AppDatabase } from '../db/database';
import { settingsManager, SettingsManager } from './settings';

export interface AiJobStatus {
  running: boolean;
  total: number;
  done: number;
  failed: number;
  lastError: string | null;
  startedAt: string | null;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export class AiSummaryService {
  private db: AppDatabase;
  private settings: SettingsManager;
  private status: AiJobStatus = {
    running: false,
    total: 0,
    done: 0,
    failed: 0,
    lastError: null,
    startedAt: null,
  };

  constructor(db: AppDatabase, settings: SettingsManager = settingsManager) {
    this.db = db;
    this.settings = settings;
  }

  getStatus(): AiJobStatus {
    return { ...this.status };
  }

  /**
   * 找出各榜单头部项目中需要生成中文简介的候选 ID 集合
   */
  collectTopCandidateIds(maxPerBoard = 100, maxTotal = 300): number[] {
    const ids = new Set<number>();
    const all = this.db.getAllRepos().filter((r) => !r.isResource);
    // 全站总 Star 头部
    const byStars = [...all].sort((a, b) => b.stars - a.stars);
    for (const r of byStars.slice(0, maxPerBoard)) ids.add(r.id);

    // 各领域头部 + 新星头部，保证分榜里的优质项目也能有中文简介
    const domainIds = new Set<string>();
    for (const r of all) for (const d of r.domains) domainIds.add(d);
    for (const did of domainIds) {
      const inDomain = all.filter((r) => r.domains.includes(did)).sort((a, b) => b.stars - a.stars);
      for (const r of inDomain.slice(0, 30)) ids.add(r.id);
      const risingInDomain = inDomain.filter((r) => r.matchedInRisingPool).slice(0, 20);
      for (const r of risingInDomain) ids.add(r.id);
    }
    return Array.from(ids).slice(0, maxTotal);
  }

  /** 后台闲时自动批量生成（幂等：正在运行时不重复启动） */
  startAutoBatch(): boolean {
    const cfg = this.settings.getEffectiveLlmConfig();
    if (!cfg.autoGenerate || !cfg.apiKey || !cfg.baseUrl) return false;
    if (this.status.running) return false;

    const ids = this.collectTopCandidateIds();
    const pending = this.db.findReposNeedingSummary(ids);
    if (pending.length === 0) return false;

    void this.runBatch(pending.map((r) => r.id));
    return true;
  }

  /** 手动触发翻译指定仓库 ID 列表（同步等待返回结果统计） */
  async runManualForRepos(repoIds: number[], limit = 50): Promise<{ success: number; failed: number; message: string }> {
    const cfg = this.settings.getEffectiveLlmConfig();
    if (!cfg.apiKey || !cfg.baseUrl) {
      return { success: 0, failed: 0, message: '请先在「设置」中填写 LLM 的 Base URL 和 API Key。' };
    }
    if (this.status.running) {
      return { success: 0, failed: 0, message: '已有 AI 简介生成任务正在后台运行，请稍候。' };
    }
    const pending = this.db.findReposNeedingSummary(repoIds).slice(0, limit);
    if (pending.length === 0) {
      return { success: 0, failed: 0, message: '所选项目的最新中文简介均已缓存，无需重复生成。' };
    }
    const result = await this.runBatch(pending.map((r) => r.id));
    return {
      success: result.done,
      failed: result.failed,
      message: `本次为 ${result.done} 个项目生成了中文简介${result.failed > 0 ? `，${result.failed} 个失败（${result.lastError || '接口错误'}）` : ''}。`,
    };
  }

  private async runBatch(repoIds: number[]): Promise<AiJobStatus> {
    const cfg = this.settings.getEffectiveLlmConfig();
    this.status = {
      running: true,
      total: repoIds.length,
      done: 0,
      failed: 0,
      lastError: null,
      startedAt: new Date().toISOString(),
    };

    const repos = this.db.getReposByIds(repoIds);
    // 并发控制为 2，避免打爆 LLM 接口限流
    const concurrency = 2;
    let index = 0;

    const worker = async () => {
      while (index < repos.length) {
        const current = repos[index++];
        try {
          const summary = await this.generateOne(current.description, current.topics, current.language, current.fullName, cfg);
          this.db.saveRepoSummary(current.id, summary);
          this.status.done += 1;
        } catch (err) {
          this.status.failed += 1;
          this.status.lastError = (err as Error).message.slice(0, 200);
          await sleep(1500);
        }
        // 轻微间隔，温和调用
        await sleep(350);
      }
    };

    try {
      await Promise.all(Array.from({ length: Math.min(concurrency, repos.length) }, () => worker()));
    } finally {
      this.status.running = false;
    }
    return this.getStatus();
  }

  private async generateOne(
    description: string,
    topics: string[],
    language: string | null,
    fullName: string,
    cfg: { baseUrl: string; apiKey: string; model: string },
  ): Promise<string> {
    const endpoint = cfg.baseUrl.replace(/\/+$/, '') + '/chat/completions';
    const prompt = [
      '请用一句不超过 45 个汉字的简体中文，客观概括下面这个 GitHub 开源项目是做什么的、核心用途是什么。',
      '要求：直接输出简介正文，不要加引号、不要以“这是一个”或“该项目”开头、不要营销吹嘘词、不要换行。',
      `仓库：${fullName}`,
      `语言：${language || '未知'}`,
      `Topics：${topics.slice(0, 12).join(', ') || '无'}`,
      `英文描述：${description || '无描述'}`,
    ].join('\n');

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30000);
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${cfg.apiKey}`,
        },
        body: JSON.stringify({
          model: cfg.model,
          messages: [{ role: 'user', content: prompt }],
          temperature: 0.2,
          max_tokens: 120,
          stream: false,
        }),
        signal: controller.signal,
      });
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error(`LLM HTTP ${res.status}: ${text.slice(0, 120)}`);
      }
      const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
      const raw = data.choices?.[0]?.message?.content?.trim() || '';
      const cleaned = raw.replace(/^["'“”「」]+|["'“”「」。]+$/g, '').split(/\r?\n/)[0].trim();
      if (!cleaned) throw new Error('LLM 返回了空简介');
      return cleaned.slice(0, 80);
    } finally {
      clearTimeout(timer);
    }
  }

  /** 测试 LLM 配置连通性 */
  async testLlmConnection(overrides?: { baseUrl?: string; apiKey?: string; model?: string }): Promise<{ ok: boolean; message: string }> {
    const effective = this.settings.getEffectiveLlmConfig();
    const baseUrl = (overrides?.baseUrl ?? effective.baseUrl).replace(/\/+$/, '');
    const apiKey = overrides?.apiKey !== undefined ? overrides.apiKey : effective.apiKey;
    const model = overrides?.model || effective.model;
    if (!baseUrl || !apiKey || !model) {
      return { ok: false, message: '请先完整填写 Base URL、API Key 和模型名称。' };
    }
    try {
      const res = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          model,
          messages: [{ role: 'user', content: '回复“ok”两个字母即可。' }],
          max_tokens: 10,
          stream: false,
        }),
        signal: AbortSignal.timeout(20000),
      });
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        return { ok: false, message: `连接失败 HTTP ${res.status}：${text.slice(0, 140)}` };
      }
      return { ok: true, message: `连接成功！模型 ${model} 可用。` };
    } catch (err) {
      return { ok: false, message: `连接异常：${(err as Error).message}` };
    }
  }
}
