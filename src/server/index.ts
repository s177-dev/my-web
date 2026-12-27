import fs from 'node:fs';
import path from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import cron, { type ScheduledTask } from 'node-cron';
import type {
  BoardKind,
  DomainsConfigFile,
  GrowthPeriod,
  ReadmeResponse,
  SettingsUpdateInput,
} from '../shared/types';
import { AppDatabase, getDatabase } from '../db/database';
import { GithubClient } from '../core/githubClient';
import { CollectionManager } from '../core/collector';
import { AiSummaryService } from '../core/aiSummary';
import { fetchOpenAiModels } from '../core/llmModels';
import { SettingsManager, settingsManager } from '../core/settings';
import { buildOverview, executeBoardQuery } from '../core/staticExporter';
import { loadDomainsConfig, PROJECT_ROOT, saveDomainsConfig } from '../core/config';
import { classifyRepo } from '../core/classifier';
import { computeBookmarkItems } from '../core/rankings';
import { rewriteMarkdownRelativeUrls } from '../core/markdownUtils';
import { formatDateInTimezone, toCronExpression } from '../core/dateUtils';

export interface BuildAppOptions {
  withStatic?: boolean;
  db?: AppDatabase;
  settings?: SettingsManager;
  onCronChange?: (fn: () => void) => void;
}

export async function buildServerApp(opts: BuildAppOptions = {}) {
  const app: FastifyInstance = Fastify({
    logger: false,
    bodyLimit: 5 * 1024 * 1024,
  });

  await app.register(cors, { origin: true });

  const db = opts.db || getDatabase();
  const settings = opts.settings || settingsManager;
  const client = new GithubClient({
    getToken: () => settings.getEffectiveGithubToken(),
    onRateLimitNotice: (msg) => console.log(`[rate-limit] ${msg}`),
  });
  const aiService = new AiSummaryService(db, settings);
  const collectionManager = new CollectionManager({
    db,
    client,
    settings,
    aiService,
  });

  let cronTask: ScheduledTask | null = null;
  const scheduleDailyCron = () => {
    if (cronTask) {
      try {
        cronTask.stop();
      } catch {
        // ignore
      }
      cronTask = null;
    }
    const timeStr = settings.getDailyCronTime();
    const tz = settings.getTimezone();
    const expr = toCronExpression(timeStr);
    try {
      cronTask = cron.schedule(
        expr,
        () => {
          if (!collectionManager.getProgress().running) {
            console.log(`[cron] 触发每日定时采集（${timeStr} ${tz}）`);
            void collectionManager.run({ trigger: 'cron' }).catch((err) => {
              console.error('[cron] 定时采集失败:', err);
            });
          }
        },
        { timezone: tz },
      );
      console.log(`[cron] 每日自动采集已调度：${timeStr} (${tz})`);
    } catch (err) {
      console.error('[cron] 定时器创建失败:', (err as Error).message);
    }
  };

  opts.onCronChange?.(scheduleDailyCron);

  // ---------------- 基础与状态 ----------------

  app.get('/api/health', async () => ({ ok: true, service: 'github-star-rankings', time: new Date().toISOString() }));

  app.get('/api/overview', async () => buildOverview(db));

  app.get('/api/status', async () => ({
    progress: collectionManager.getProgress(),
    ai: aiService.getStatus(),
    recentRuns: db.getRecentCollectionRuns(8),
  }));

  app.get('/api/board', async (req) => {
    const q = req.query as Record<string, string | undefined>;
    const kind: BoardKind = q.kind === 'growth' ? 'growth' : 'stars';
    const period: GrowthPeriod = q.period === 'week' || q.period === 'month' ? q.period : 'day';
    const limit = q.limit ? parseInt(q.limit, 10) : 50;
    const date = q.date && /^\d{4}-\d{2}-\d{2}$/.test(q.date) ? q.date : null;

    return executeBoardQuery(
      { db },
      {
        scope: q.scope || 'all',
        kind,
        period,
        date,
        limit: Number.isFinite(limit) && limit > 0 ? limit : 50,
        includeResource: q.includeResource === 'true' || q.includeResource === '1',
        language: q.language || null,
        sortByDailyAvg: q.sortByDailyAvg === 'true' || q.sortByDailyAvg === '1',
      },
    );
  });

  app.post('/api/collect', async (_req, reply) => {
    const res = collectionManager.triggerManual();
    return reply.code(res.started ? 202 : 200).send(res);
  });

  // ---------------- 收藏夹 ----------------

  app.get('/api/bookmarks', async () => {
    const allRepos = new Map(db.getAllRepos().map((r) => [r.id, r]));
    const latestSnapshotDate = db.getLatestSnapshotDate();
    const snapshotDatesAsc = [...db.getSnapshotDates()].sort();
    const starsCache = new Map<string, Map<number, number>>();
    const getStarsForDate = (d: string) => {
      let m = starsCache.get(d);
      if (!m) {
        m = db.getStarsMapForDate(d);
        starsCache.set(d, m);
      }
      return m;
    };
    const items = computeBookmarkItems(db.getBookmarksRaw(), {
      reposById: allRepos,
      latestSnapshotDate,
      snapshotDatesAsc,
      getStarsForDate,
      getSparkline: (repoId) => {
        const upTo = latestSnapshotDate || '9999-12-31';
        return db.getSparklinesBatch([repoId], upTo, 14).get(repoId) || [];
      },
    });
    return { items };
  });

  app.post('/api/bookmarks', async (req, reply) => {
    const body = (req.body || {}) as { repoId?: number; note?: string };
    const repoId = Number(body.repoId);
    if (!Number.isInteger(repoId) || repoId <= 0) {
      return reply.code(400).send({ message: '无效的 repoId' });
    }
    if (!db.getRepoById(repoId)) {
      return reply.code(404).send({ message: '该项目不在本地数据库中，无法收藏' });
    }
    db.addBookmark(repoId, typeof body.note === 'string' ? body.note.slice(0, 500) : '');
    return { ok: true };
  });

  app.patch('/api/bookmarks/:repoId', async (req, reply) => {
    const repoId = Number((req.params as { repoId: string }).repoId);
    const body = (req.body || {}) as { note?: string };
    if (!Number.isInteger(repoId)) return reply.code(400).send({ message: '无效的 repoId' });
    db.updateBookmarkNote(repoId, String(body.note || '').slice(0, 500));
    return { ok: true };
  });

  app.delete('/api/bookmarks/:repoId', async (req) => {
    const repoId = Number((req.params as { repoId: string }).repoId);
    db.removeBookmark(repoId);
    return { ok: true };
  });

  // ---------------- README ----------------

  app.get('/api/readme/:repoId', async (req, reply) => {
    const repoId = Number((req.params as { repoId: string }).repoId);
    const repo = db.getRepoById(repoId);
    if (!repo) return reply.code(404).send({ message: '未找到该项目记录' });

    const cached = db.getCachedReadme(repoId);
    if (cached) {
      const res: ReadmeResponse = {
        markdown: rewriteMarkdownRelativeUrls(cached.markdown, repo.owner, repo.name, repo.defaultBranch).slice(0, 500_000),
        sourceUrl: cached.sourceUrl,
        fromCache: true,
        cachedAt: cached.cachedAt,
      };
      return res;
    }

    try {
      const fetched = await client.fetchReadmeMarkdown(repo.owner, repo.name, repo.defaultBranch);
      db.saveReadmeCache(repoId, fetched.markdown, fetched.sourceUrl);
      const res: ReadmeResponse = {
        markdown: rewriteMarkdownRelativeUrls(fetched.markdown, repo.owner, repo.name, repo.defaultBranch).slice(0, 500_000),
        sourceUrl: fetched.sourceUrl,
        fromCache: false,
        cachedAt: new Date().toISOString(),
      };
      return res;
    } catch (err) {
      return reply.code(502).send({
        message: `暂时无法加载 README：${(err as Error).message}。您可以直接在 GitHub 页面查看。`,
      });
    }
  });

  // ---------------- 设置与密钥测试 ----------------

  app.get('/api/settings', async () => settings.toPublic());

  app.put('/api/settings', async (req) => {
    const input = (req.body || {}) as SettingsUpdateInput;
    const updated = settings.update(input);
    scheduleDailyCron();
    if (updated.llmAutoGenerate && updated.llmApiKeyConfigured) {
      aiService.startAutoBatch();
    }
    return updated;
  });

  app.post('/api/settings/test-github', async (req) => {
    const body = (req.body || {}) as { token?: string };
    let tokenToTest: string | undefined = body.token;
    if (tokenToTest && tokenToTest.includes('••••')) tokenToTest = undefined;
    return client.testConnection(tokenToTest);
  });

  app.post('/api/settings/fetch-models', async (req) => {
    const body = (req.body || {}) as { baseUrl?: string; apiKey?: string };
    const effective = settings.getEffectiveLlmConfig();
    const baseUrl = typeof body.baseUrl === 'string' && body.baseUrl.trim() ? body.baseUrl.trim() : effective.baseUrl;
    let apiKey = body.apiKey;
    if (apiKey && apiKey.includes('••••')) apiKey = undefined;
    const finalKey = apiKey !== undefined && apiKey.trim() !== '' ? apiKey.trim() : effective.apiKey;
    return fetchOpenAiModels(baseUrl, finalKey);
  });

  app.post('/api/settings/test-llm', async (req) => {
    const body = (req.body || {}) as { baseUrl?: string; apiKey?: string; model?: string };
    let apiKey = body.apiKey;
    if (apiKey && apiKey.includes('••••')) apiKey = undefined;
    return aiService.testLlmConnection({ baseUrl: body.baseUrl, apiKey, model: body.model });
  });

  // ---------------- AI 简介 ----------------

  app.post('/api/ai/summarize', async (req) => {
    const body = (req.body || {}) as { repoIds?: number[] };
    const ids = Array.isArray(body.repoIds) ? body.repoIds.map(Number).filter((n) => Number.isInteger(n) && n > 0) : [];
    if (ids.length === 0) {
      return { success: 0, failed: 0, message: '请先提供要生成简介的项目列表（例如点击「翻译本页」）。' };
    }
    return aiService.runManualForRepos(ids, 50);
  });

  // ---------------- 领域规则配置 ----------------

  app.get('/api/domains/config', async () => loadDomainsConfig(true));

  app.put('/api/domains/config', async (req, reply) => {
    try {
      const next = req.body as DomainsConfigFile;
      saveDomainsConfig(next);
      const saved = loadDomainsConfig(true);
      const count = db.reclassifyAll((repo) => classifyRepo(repo, saved));
      return { ok: true, message: `规则已保存，并已对本地 ${count} 个已入库项目重新分类（无需重新抓取）。`, overview: buildOverview(db) };
    } catch (err) {
      return reply.code(400).send({ message: `配置格式有误：${(err as Error).message}` });
    }
  });

  app.post('/api/domains/reload', async (_req, reply) => {
    try {
      const fresh = loadDomainsConfig(true);
      const count = db.reclassifyAll((repo) => classifyRepo(repo, fresh));
      return { ok: true, message: `已重新读取 config/domains.json，并对 ${count} 个项目重新打标。`, overview: buildOverview(db) };
    } catch (err) {
      return reply.code(400).send({ message: `domains.json 解析失败：${(err as Error).message}` });
    }
  });

  // ---------------- 前端静态文件托管（生产/单端口模式） ----------------

  const webDist = path.join(PROJECT_ROOT, 'dist', 'web');
  const indexHtmlPath = path.join(webDist, 'index.html');
  if (opts.withStatic !== false && fs.existsSync(indexHtmlPath)) {
    await app.register(fastifyStatic, {
      root: webDist,
      index: ['index.html'],
    });
  }

  app.setNotFoundHandler(async (req, reply) => {
    const urlPath = req.url.split('?')[0];
    if (!urlPath.startsWith('/api') && req.method === 'GET' && fs.existsSync(indexHtmlPath)) {
      return reply.sendFile('index.html');
    }
    if (!urlPath.startsWith('/api') && req.method === 'GET') {
      return reply
        .type('text/html; charset=utf-8')
        .send(
          '<html><body style="font-family:sans-serif;padding:40px;line-height:1.7"><h2>前端尚未构建</h2><p>开发模式请访问 Vite 开发地址（默认 <code>http://localhost:5173</code>）。</p><p>或运行 <code>pnpm build</code> 后刷新本页，即可在单端口下访问完整应用。</p></body></html>',
        );
    }
    return reply.code(404).send({ message: '接口不存在' });
  });

  app.addHook('onClose', async () => {
    if (cronTask) {
      try {
        cronTask.stop();
      } catch {
        // ignore
      }
    }
  });

  return { app, scheduleDailyCron, collectionManager };
}

async function isPortFree(port: number, host: string): Promise<boolean> {
  const net = await import('node:net');
  return new Promise<boolean>((resolve) => {
    const srv = net.createServer();
    srv.once('error', () => resolve(false));
    srv.once('listening', () => {
      srv.close(() => resolve(true));
    });
    srv.listen({ port, host });
  });
}

async function start() {
  const { app, scheduleDailyCron, collectionManager } = await buildServerApp();
  scheduleDailyCron();

  const basePort = Number(process.env.PORT || 32100) || 32100;
  const host = process.env.HOST || '127.0.0.1';
  let listeningPort = basePort;
  let started = false;

  for (let p = basePort; p < basePort + 30; p++) {
    const free = await isPortFree(p, host);
    if (!free) {
      console.warn(`[server] 端口 ${p} 已被占用，自动顺延尝试下一个端口…`);
      continue;
    }
    try {
      await app.listen({ port: p, host });
      listeningPort = p;
      started = true;
      break;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'EADDRINUSE') {
        continue;
      }
      throw err;
    }
  }

  if (!started) {
    throw new Error(`未找到可用端口（尝试了 ${basePort} ~ ${basePort + 29}）`);
  }

  console.log('======================================================');
  console.log(`  GitHub 多领域 Star 榜单 已启动`);
  console.log(`  本地访问地址: http://localhost:${listeningPort}`);
  console.log(`  每日自动采集: ${settingsManager.getDailyCronTime()} (${settingsManager.getTimezone()})`);
  console.log('======================================================');

  // 开机补抓：启动 15 秒后检查“今天是否已有完整采集记录”，若无且开启了开机自动补抓则自动执行
  setTimeout(() => {
    try {
      if (!settingsManager.load().autoCollectOnStartup) return;
      const today = formatDateInTimezone(new Date(), settingsManager.getTimezone());
      const lastFullDate = getDatabase().getMeta('last_full_collection_date');
      if (lastFullDate !== today && !collectionManager.getProgress().running) {
        console.log(`[startup] 今日（${today}）尚未完成采集，启动后台自动补抓（trigger=startup）…`);
        void collectionManager.run({ trigger: 'startup' }).catch((err) => {
          console.error('[startup] 自动补抓执行失败:', err);
        });
      }
    } catch (err) {
      console.error('[startup] 开机补抓检查失败:', err);
    }
  }, 15_000);

  return listeningPort;
}

// 只有直接运行该文件（而非测试 import）时才启动 HTTP 监听
import { fileURLToPath } from 'node:url';
const isDirectRun = Boolean(process.argv[1]) && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  void start().catch((err) => {
    console.error('服务启动失败:', err);
    process.exit(1);
  });
}
