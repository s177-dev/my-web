import { describe, expect, it } from 'vitest';
import type { DomainRule, DomainsConfigFile, GlobalRules, RepoRecord } from '../src/shared/types';
import { containsKeyword, isResourceRepo, matchDomainIds, classifyRepo } from '../src/core/classifier';
import { computeBoard, resolveBaseDate } from '../src/core/rankings';
import { rewriteMarkdownRelativeUrls } from '../src/core/markdownUtils';
import { maskSecret } from '../src/core/settings';
import { GithubClient } from '../src/core/githubClient';
import { AppDatabase } from '../src/db/database';
import { executeBoardQuery } from '../src/core/staticExporter';

const testRules: GlobalRules = {
  excludeArchived: true,
  excludeForks: true,
  filterResourceRepos: true,
  resourceTopics: ['awesome', 'awesome-list', 'books', 'tutorial'],
  resourceNamePatterns: ['^awesome[-_]'],
  resourceDescriptionPatterns: ['curated list of'],
  whitelistRepos: ['owner/awesome-special'],
  blacklistRepos: ['bad/blocked'],
};

const testDomains: DomainRule[] = [
  {
    id: 'ai',
    name: 'AI 与大模型',
    icon: '🧠',
    enabled: true,
    hotQueries: ['topic:llm'],
    matchTopics: ['llm', 'machine-learning'],
    matchKeywords: ['llm', 'ai agent'],
  },
  {
    id: 'backend',
    name: '后端与架构',
    icon: '⚙️',
    enabled: true,
    hotQueries: ['topic:backend'],
    matchTopics: ['backend', 'web-framework'],
    matchKeywords: ['backend', 'microservice'],
  },
  {
    id: 'disabled-domain',
    name: '停用领域',
    icon: '❌',
    enabled: false,
    hotQueries: [],
    matchTopics: ['secret'],
    matchKeywords: [],
  },
];

const testConfig: DomainsConfigFile = {
  fetchConfig: {
    activeProfile: 'balanced',
    profiles: { balanced: { minHotStars: 500, minRisingStars: 100, risingDays: 90, hotPagesPerQuery: 2, risingGlobalPages: 7, minRisingPerDomain: 15 } },
  },
  globalRules: testRules,
  domains: testDomains,
};

let nextRepoId = 100;
function makeRepo(partial: Partial<RepoRecord>): RepoRecord {
  nextRepoId += 1;
  return {
    id: nextRepoId,
    owner: 'owner',
    name: `repo-${nextRepoId}`,
    fullName: `owner/repo-${nextRepoId}`,
    htmlUrl: 'https://github.com/owner/repo',
    description: '',
    summaryZh: null,
    language: 'TypeScript',
    topics: [],
    stars: 1000,
    forks: 100,
    createdAt: '2026-10-01T00:00:00Z',
    pushedAt: '2026-12-26T00:00:00Z',
    updatedAt: '2026-12-26T00:00:00Z',
    defaultBranch: 'main',
    archived: false,
    fork: false,
    ownerAvatar: '',
    domains: ['ai'],
    isResource: false,
    matchedInRisingPool: false,
    lastSeenAt: '2026-12-27T00:00:00Z',
    ...partial,
  };
}

describe('关键词词边界与分类过滤', () => {
  it('词边界防止把普通单词子串误判为关键词', () => {
    expect(containsKeyword('we said hello', 'ai')).toBe(false);
    expect(containsKeyword('an ai agent framework', 'ai')).toBe(true);
    expect(containsKeyword('c++ compiler toolchain', 'c++')).toBe(true);
    expect(containsKeyword('next.js application', 'next.js')).toBe(true);
    expect(containsKeyword('nextjs application', 'next.js')).toBe(false);
  });

  it('资源仓库识别与白名单豁免', () => {
    const r1 = { name: 'awesome-go', fullName: 'x/awesome-go', description: 'list', topics: ['go'] };
    expect(isResourceRepo(r1, testRules)).toBe(true);

    const r2 = { name: 'cool-lib', fullName: 'x/cool-lib', description: '', topics: ['books'] };
    expect(isResourceRepo(r2, testRules)).toBe(true);

    const wl = { name: 'awesome-special', fullName: 'owner/awesome-special', description: '', topics: ['awesome-list'] };
    expect(isResourceRepo(wl, testRules)).toBe(false);
  });

  it('跨领域项目可命中多个领域，且不命中停用领域', () => {
    const cls = classifyRepo(
      { name: 'hybrid-ai-server', fullName: 'o/hybrid-ai-server', description: 'An LLM web-framework server', topics: ['llm', 'web-framework', 'secret'] },
      testConfig,
    );
    expect(cls.domains).toEqual(['ai', 'backend']); // 不包含 disabled-domain
  });
});

describe('榜单差值、基准匹配与新星过渡', () => {
  const dates = ['2026-12-24', '2026-12-25', '2026-12-26', '2026-12-27'];
  const rA = makeRepo({ id: 1, fullName: 'o/ai-a', domains: ['ai', 'backend'], stars: 5100 });
  const rB = makeRepo({ id: 2, fullName: 'o/ai-b', domains: ['ai'], stars: 8000 });
  const rC = makeRepo({ id: 3, fullName: 'o/be-c', domains: ['backend'], stars: 12000 });
  const rRes = makeRepo({ id: 4, fullName: 'o/awesome-list', domains: ['ai'], isResource: true, stars: 999999 });
  const repos = [rA, rB, rC, rRes];

  // 每个日期各仓库的 star
  const table: Record<string, Record<number, number>> = {
    '2026-12-24': { 1: 4900, 2: 7800, 3: 11800, 4: 999000 },
    '2026-12-25': { 1: 4950, 2: 7900, 3: 11900, 4: 999100 },
    '2026-12-26': { 1: 5000, 2: 7950, 3: 11950, 4: 999500 },
    '2026-12-27': { 1: 5100, 2: 8000, 3: 12000, 4: 999999 },
  };

  const runBoard = (overrides: Partial<Parameters<typeof computeBoard>[0]> = {}, customDates = dates) =>
    computeBoard({
      repos,
      scope: 'all',
      kind: 'stars',
      period: 'day',
      targetDate: null,
      limit: 50,
      includeResource: false,
      enabledDomainIds: new Set(['ai', 'backend']),
      globalRules: testRules,
      bookmarkIds: new Set<number>(),
      snapshotDatesAsc: customDates,
      latestSnapshotDate: customDates[customDates.length - 1] || null,
      earliestSnapshotDate: customDates[0] || null,
      lastCollectedAt: null,
      getStarsForDate: (d) => new Map(Object.entries(table[d] || {}).map(([k, v]) => [Number(k), v])),
      getSparkline: () => [],
      ...overrides,
    });

  it('高 Star 总榜跨领域去重且默认过滤资源合集', () => {
    const res = runBoard({ kind: 'stars', scope: 'all' });
    expect(res.items.map((i) => i.repo.id)).toEqual([3, 2, 1]); // rA 同时属于 ai 和 backend，只出现一次
    expect(res.items.some((i) => i.repo.id === 4)).toBe(false); // 资源合集被过滤
  });

  it('打开包含资源合集开关后资源仓库可上榜', () => {
    const res = runBoard({ kind: 'stars', includeResource: true });
    expect(res.items[0].repo.id).toBe(4);
  });

  it('日增榜按昨日差值排序，分领域只统计该领域', () => {
    // 日增：A +100, B +50, C +50，资源不显示
    const res = runBoard({ kind: 'growth', period: 'day' });
    expect(res.meta.baseDate).toBe('2026-12-26');
    expect(res.meta.daysDiff).toBe(1);
    expect(res.items[0].repo.id).toBe(1);
    expect(res.items[0].delta).toBe(100);
    expect(res.meta.isRisingFallback).toBe(false);

    const aiOnly = runBoard({ kind: 'stars', scope: 'ai' });
    expect(aiOnly.items.map((i) => i.repo.id)).toEqual([2, 1]);
  });

  it('昨日漏抓时自动取最近快照并计算 daysDiff，支持日均折算排序', () => {
    const datesWithGap = ['2026-12-24', '2026-12-25', '2026-12-27']; // 26 号缺失
    const res = runBoard({ kind: 'growth', period: 'day' }, datesWithGap);
    // 27 号 vs 25 号：A +150 (2天日均75), B +100 (日均50), C +100 (日均50)
    expect(res.meta.baseDate).toBe('2026-12-25');
    expect(res.meta.daysDiff).toBe(2);
    expect(res.items[0].delta).toBe(150);
    expect(res.meta.fallbackNotice).toContain('累计增长');
  });

  it('快照不足周期长度时周增进入积累期提示', () => {
    // 24、25 只有 1 天间隔历史（相对 25 号只有 1 天）
    const fewDates = ['2026-12-24', '2026-12-25'];
    const res = runBoard({ kind: 'growth', period: 'week', targetDate: '2026-12-25' }, fewDates);
    expect(res.meta.isPartialWeekOrMonth).toBe(true);
    expect(res.meta.daysDiff).toBe(1);
    expect(res.meta.fallbackNotice).toContain('数据积累中');
  });

  it('首日只有一天快照时增长榜触发新星过渡', () => {
    const rNew1 = makeRepo({ id: 11, domains: ['ai'], stars: 900, matchedInRisingPool: true, createdAt: '2026-12-01T00:00:00Z' });
    const rNew2 = makeRepo({ id: 12, domains: ['ai'], stars: 1500, matchedInRisingPool: true, createdAt: '2026-12-05T00:00:00Z' });
    const oneDay = ['2026-12-27'];
    const res = computeBoard({
      repos: [rNew1, rNew2],
      scope: 'all',
      kind: 'growth',
      period: 'day',
      targetDate: null,
      limit: 50,
      includeResource: false,
      enabledDomainIds: new Set(['ai', 'backend']),
      globalRules: testRules,
      bookmarkIds: new Set(),
      snapshotDatesAsc: oneDay,
      latestSnapshotDate: '2026-12-27',
      earliestSnapshotDate: '2026-12-27',
      lastCollectedAt: null,
      getStarsForDate: () => new Map([[11, 900], [12, 1500]]),
      getSparkline: () => [],
    });
    expect(res.meta.isRisingFallback).toBe(true);
    expect(res.items.map((i) => i.repo.id)).toEqual([12, 11]); // 按总 star 降序
    expect(res.items[0].delta).toBeNull(); // 不编造增量数字
    expect(res.meta.fallbackNotice).toContain('新星过渡模式');

    // 补充验证：热门通道搜到的近90天新项目也算新星，且不足20个时会用热门项目补足
    const oldHot = makeRepo({ id: 13, domains: ['ai'], stars: 50000, createdAt: '2020-01-01T00:00:00Z' });
    const newFromHot = makeRepo({ id: 14, domains: ['ai'], stars: 700, matchedInRisingPool: false, createdAt: '2026-12-10T00:00:00Z' });
    const res2 = computeBoard({
      repos: [oldHot, newFromHot],
      scope: 'all',
      kind: 'growth',
      period: 'day',
      targetDate: null,
      limit: 50,
      includeResource: false,
      enabledDomainIds: new Set(['ai']),
      globalRules: testRules,
      bookmarkIds: new Set(),
      snapshotDatesAsc: oneDay,
      latestSnapshotDate: '2026-12-27',
      earliestSnapshotDate: '2026-12-27',
      lastCollectedAt: null,
      getStarsForDate: () => new Map([[13, 50000], [14, 700]]),
      getSparkline: () => [],
    });
    expect(res2.items[0].repo.id).toBe(14); // 700 star 的新项目排在 50000 star 老项目前面（新星优先）
    expect(res2.items.some((i) => i.repo.id === 13)).toBe(true); // 不足20个时用热门项目补足
  });

  it('历史日期回看自动回退到最近可用采集日', () => {
    const res = runBoard({ kind: 'stars', targetDate: '2026-12-23' });
    expect(res.meta.actualDate).toBe('2026-12-24');
    expect(res.meta.fallbackNotice).toContain('早于最早采集日');

    const res2 = runBoard({ kind: 'stars', targetDate: '2026-12-26' });
    expect(res2.meta.actualDate).toBe('2026-12-26');
    expect(res2.meta.isHistorical).toBe(true);
    expect(res2.items.map((i) => i.repo.id)).toEqual([3, 2, 1]);
  });

  it('resolveBaseDate 对标准周增优先选 7 天前', () => {
    const d = ['2026-12-10', '2026-12-20', '2026-12-23', '2026-12-26'];
    const r = resolveBaseDate('2026-12-27', 'week', d);
    expect(r.baseDate).toBe('2026-12-20');
    expect(r.daysDiff).toBe(7);
  });
});

describe('README 相对地址改写与密钥脱敏', () => {
  it('相对图片和链接改写为 GitHub 绝对地址，代码块与外链不动', () => {
    const md = [
      '# Demo',
      '![logo](./assets/logo.png)',
      '[文档](docs/guide.md)',
      '[官网](https://example.com)',
      '```bash',
      '![in-code](./should-not-change.png)',
      '```',
    ].join('\n');
    const out = rewriteMarkdownRelativeUrls(md, 'octocat', 'hello-world', 'main');
    expect(out).toContain('https://raw.githubusercontent.com/octocat/hello-world/main/assets/logo.png');
    expect(out).toContain('https://github.com/octocat/hello-world/blob/main/docs/guide.md');
    expect(out).toContain('[官网](https://example.com)');
    expect(out).toContain('![in-code](./should-not-change.png)');

    // HTML 标签里的相对 src / href 也应被改写，代码块内的 HTML 不改
    const mdHtml = '<div align="center"><img src="docs/logo.png" width="120"></div>\n[go](<a href="guide/intro.md">x</a>)\n```html\n<img src="docs/keep.png">\n```';
    const outHtml = rewriteMarkdownRelativeUrls(mdHtml, 'octocat', 'demo', 'main');
    expect(outHtml).toContain('<img src="https://raw.githubusercontent.com/octocat/demo/main/docs/logo.png" width="120">');
    expect(outHtml).toContain('href="https://github.com/octocat/demo/blob/main/guide/intro.md"');
    expect(outHtml).toContain('<img src="docs/keep.png">');
  });

  it('密钥脱敏不暴露中间内容', () => {
    const m = maskSecret('sk-1234567890abcdef1234');
    expect(m).not.toContain('34567890');
    expect(m).toContain('••••');
    expect(maskSecret('')).toBe('');
  });
});

describe('GitHub 客户端 Token 降级与重试', () => {
  it('401 时自动降级为无 Token 模式重发请求', async () => {
    let call = 0;
    const seenAuth: (string | null)[] = [];
    const mockFetch = (async (_url: unknown, init?: RequestInit) => {
      call += 1;
      const headers = (init?.headers || {}) as Record<string, string>;
      seenAuth.push(headers.Authorization || null);
      if (call === 1) {
        return new Response(JSON.stringify({ message: 'Bad credentials' }), { status: 401, headers: { date: new Date().toUTCString() } });
      }
      return new Response(JSON.stringify({ total_count: 0, incomplete_results: false, items: [] }), {
        status: 200,
        headers: { date: new Date().toUTCString(), 'content-type': 'application/json' },
      });
    }) as unknown as typeof fetch;

    const client = new GithubClient({
      getToken: () => 'ghp_invalid_token_for_test',
      fetchImpl: mockFetch,
      searchIntervalTokenMs: 0,
    });
    const res = await client.searchRepositories('topic:llm', 1, 100);
    expect(res.total_count).toBe(0);
    expect(call).toBe(2);
    expect(seenAuth[0]).toContain('ghp_invalid_token_for_test');
    expect(seenAuth[1]).toBeNull();
    expect(client.hasToken()).toBe(false); // 已降级无 Token
  });
});

describe('SQLite 内存库快照 UPSERT 与全链路榜单查询', () => {
  it('同一天重复采集覆盖当天快照不重复；多天后差值正确', () => {
    const db = new AppDatabase(':memory:');
    const base = makeRepo({ id: 5001, fullName: 'test/llm-proj', domains: ['ai'], stars: 1000 });

    const upsertDay = (date: string, stars: number) => {
      db.upsertReposWithSnapshots([
        { repo: { ...base, stars }, snapshotDate: date, recordedAt: `${date}T08:00:00Z` },
      ]);
    };

    upsertDay('2026-12-25', 1000);
    upsertDay('2026-12-26', 1050);
    upsertDay('2026-12-26', 1080); // 同一天二次刷新：覆盖 26 号为 1080
    upsertDay('2026-12-27', 1130);

    expect(db.getSnapshotDates()).toEqual(['2026-12-27', '2026-12-26', '2026-12-25']);
    expect(db.getStarsMapForDate('2026-12-26').get(5001)).toBe(1080);

    // 注入测试配置避免读真实 config
    const growth = executeBoardQuery(
      { db, loadConfig: () => testConfig },
      { scope: 'all', kind: 'growth', period: 'day', limit: 50 },
    );
    expect(growth.meta.actualDate).toBe('2026-12-27');
    expect(growth.meta.baseDate).toBe('2026-12-26');
    expect(growth.items.length).toBe(1);
    expect(growth.items[0].delta).toBe(50); // 1130 - 1080

    // 验证收藏与删除
    db.addBookmark(5001, '很棒的库');
    expect(db.isBookmarked(5001)).toBe(true);
    expect(db.getBookmarkRepoIds()).toEqual([5001]);
    db.removeBookmark(5001);
    expect(db.isBookmarked(5001)).toBe(false);

    db.close();
  });

  void matchDomainIds;
});

describe('快照分片导入导出与设置环境变量优先级', () => {
  it('每日快照分片可导出并完整导入新库（幂等）', async () => {
    const fs = await import('node:fs');
    const os = await import('node:os');
    const path = await import('node:path');
    const { exportDailySnapshotShard, importSnapshotShards } = await import('../src/core/snapshotShards');

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gsr-shard-'));
    try {
      const db1 = new AppDatabase(':memory:');
      const r1 = makeRepo({ id: 77001, stars: 3210 });
      const r2 = makeRepo({ id: 77002, stars: 6543 });
      db1.upsertReposWithSnapshots([
        { repo: r1, snapshotDate: '2026-12-27', recordedAt: '2026-12-27T08:00:00Z' },
        { repo: r2, snapshotDate: '2026-12-27', recordedAt: '2026-12-27T08:00:00Z' },
      ], new Set());
      const exp = exportDailySnapshotShard(db1, tmp, '2026-12-27');
      expect(exp.count).toBe(2);
      expect(fs.existsSync(path.join(tmp, '2026-12-27.json'))).toBe(true);

      const db2 = new AppDatabase(':memory:');
      const imp = importSnapshotShards(db2, tmp);
      expect(imp.importedFiles).toBe(1);
      expect(imp.importedRows).toBe(2);
      expect(db2.getStarsMapForDate('2026-12-27').get(77002)).toBe(6543);
      // 幂等重复导入不翻倍
      importSnapshotShards(db2, tmp);
      expect(db2.db.prepare('SELECT COUNT(*) AS c FROM snapshots').get()).toMatchObject({ c: 2 });
      db1.close();
      db2.close();
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('SettingsManager：未显式在文件保存时优先环境变量，显式保存后优先文件', async () => {
    const fs = await import('node:fs');
    const os = await import('node:os');
    const path = await import('node:path');
    const { SettingsManager } = await import('../src/core/settings');
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gsr-set-'));
    const file = path.join(tmp, 'settings.json');
    const oldBase = process.env.LLM_BASE_URL;
    const oldModel = process.env.LLM_MODEL;
    try {
      process.env.LLM_BASE_URL = 'https://api.env-test.example/v1';
      process.env.LLM_MODEL = 'env-model-x';
      const sm = new SettingsManager(file);
      expect(sm.getEffectiveLlmConfig().baseUrl).toBe('https://api.env-test.example/v1');
      expect(sm.getEffectiveLlmConfig().model).toBe('env-model-x');

      sm.update({ llmBaseUrl: 'https://api.file-test.example/v1', llmModel: 'file-model-y' });
      const sm2 = new SettingsManager(file); // 重新从磁盘读取实例
      expect(sm2.getEffectiveLlmConfig().baseUrl).toBe('https://api.file-test.example/v1');
      expect(sm2.getEffectiveLlmConfig().model).toBe('file-model-y');
    } finally {
      if (oldBase === undefined) delete process.env.LLM_BASE_URL;
      else process.env.LLM_BASE_URL = oldBase;
      if (oldModel === undefined) delete process.env.LLM_MODEL;
      else process.env.LLM_MODEL = oldModel;
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
