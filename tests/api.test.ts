import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildServerApp } from '../src/server/index';
import { AppDatabase } from '../src/db/database';
import { SettingsManager } from '../src/core/settings';
import type { FastifyInstance } from 'fastify';

let app: FastifyInstance;
let db: AppDatabase;
let tmpDir: string;

describe('HTTP API 端到端测试（内存数据库与临时设置隔离）', () => {
  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gsr-test-'));
    db = new AppDatabase(':memory:');
    const settings = new SettingsManager(path.join(tmpDir, 'settings.json'));

    const built = await buildServerApp({ db, settings, withStatic: false });
    app = built.app;
    await app.ready();

    // 预置少量测试仓库与两天快照
    for (let i = 1; i <= 5; i++) {
      db.upsertReposWithSnapshots([
        {
          repo: {
            id: 9000 + i,
            owner: 'testorg',
            name: `llm-tool-${i}`,
            fullName: `testorg/llm-tool-${i}`,
            htmlUrl: `https://github.com/testorg/llm-tool-${i}`,
            description: `Test LLM repository ${i}`,
            summaryZh: null,
            language: 'Python',
            topics: ['llm'],
            stars: 1000 + i * 100 + 50,
            forks: 10,
            createdAt: '2026-11-01T00:00:00Z',
            pushedAt: '2026-12-26T00:00:00Z',
            updatedAt: '2026-12-26T00:00:00Z',
            defaultBranch: 'main',
            archived: false,
            fork: false,
            ownerAvatar: '',
            domains: ['ai'],
            isResource: false,
            matchedInRisingPool: false,
          },
          snapshotDate: '2026-12-26',
          recordedAt: '2026-12-26T08:00:00Z',
        },
      ]);
      // 26 号星数少一点用于差值
      db.updateRepoStars(9000 + i, 1000 + i * 100, 10, '2026-12-26', '2026-12-26T08:00:00Z');
      // 27 号星数
      db.updateRepoStars(9000 + i, 1000 + i * 100 + 50, 11, '2026-12-27', '2026-12-27T08:00:00Z');
    }
    db.setMeta('last_collected_at', '2026-12-27T08:05:00.000Z');
  });

  afterAll(async () => {
    await app.close();
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('GET /api/health 与 /api/overview 正常返回', async () => {
    const h = await app.inject({ method: 'GET', url: '/api/health' });
    expect(h.statusCode).toBe(200);
    expect(h.json().ok).toBe(true);

    const o = await app.inject({ method: 'GET', url: '/api/overview' });
    expect(o.statusCode).toBe(200);
    const body = o.json();
    expect(body.hasAnyData).toBe(true);
    expect(body.latestSnapshotDate).toBe('2026-12-27');
    expect(body.domains.length).toBeGreaterThanOrEqual(10);
    const ai = body.domains.find((d: { id: string }) => d.id === 'ai');
    expect(ai.repoCount).toBe(5);
  });

  it('GET /api/board 返回正确的高 Star 和日增榜单', async () => {
    const stars = await app.inject({ method: 'GET', url: '/api/board?scope=ai&kind=stars&limit=10' });
    expect(stars.statusCode).toBe(200);
    const sBody = stars.json();
    expect(sBody.items.length).toBe(5);
    expect(sBody.items[0].repo.id).toBe(9005); // star 最高

    const growth = await app.inject({ method: 'GET', url: '/api/board?scope=ai&kind=growth&period=day&limit=10' });
    const gBody = growth.json();
    expect(gBody.meta.baseDate).toBe('2026-12-26');
    expect(gBody.items.every((it: { delta: number }) => it.delta === 50)).toBe(true);
  });

  it('收藏夹增删查与备注更新正常', async () => {
    const add = await app.inject({ method: 'POST', url: '/api/bookmarks', payload: { repoId: 9001, note: '关注测试' } });
    expect(add.statusCode).toBe(200);

    const list1 = await app.inject({ method: 'GET', url: '/api/bookmarks' });
    expect(list1.json().items.length).toBe(1);
    expect(list1.json().items[0].note).toBe('关注测试');
    expect(list1.json().items[0].deltaDay).toBe(50);

    const patch = await app.inject({ method: 'PATCH', url: '/api/bookmarks/9001', payload: { note: '新备注' } });
    expect(patch.statusCode).toBe(200);
    const list2 = await app.inject({ method: 'GET', url: '/api/bookmarks' });
    expect(list2.json().items[0].note).toBe('新备注');

    const del = await app.inject({ method: 'DELETE', url: '/api/bookmarks/9001' });
    expect(del.statusCode).toBe(200);
    const list3 = await app.inject({ method: 'GET', url: '/api/bookmarks' });
    expect(list3.json().items.length).toBe(0);
  });

  it('设置接口脱敏存储且不向客户端泄露明文密钥', async () => {
    const put = await app.inject({
      method: 'PUT',
      url: '/api/settings',
      payload: { githubToken: 'ghp_super_secret_token_123456', llmApiKey: 'sk-secret-llm-key-999999', llmModel: 'test-model' },
    });
    expect(put.statusCode).toBe(200);
    const body = put.json();
    expect(body.githubTokenConfigured).toBe(true);
    expect(JSON.stringify(body)).not.toContain('ghp_super_secret_token_123456');
    expect(JSON.stringify(body)).not.toContain('sk-secret-llm-key-999999');
    expect(body.llmApiKeyMasked).toContain('••••');

    const get = await app.inject({ method: 'GET', url: '/api/settings' });
    expect(JSON.stringify(get.json())).not.toContain('sk-secret-llm-key-999999');
  });

  it('AI 简介接口在未配置有效 Key 或空列表时给出友好提示', async () => {
    // 清除刚配置的 LLM Key
    await app.inject({ method: 'PUT', url: '/api/settings', payload: { clearLlmApiKey: true, llmBaseUrl: '' } });
    const res = await app.inject({ method: 'POST', url: '/api/ai/summarize', payload: { repoIds: [9001] } });
    expect(res.statusCode).toBe(200);
    expect(res.json().success).toBe(0);
    expect(res.json().message).toContain('Base URL');
  });
});
