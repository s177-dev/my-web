import { describe, expect, it } from 'vitest';
import { fetchOpenAiModels } from '../src/core/llmModels';

describe('OpenAI 兼容获取模型列表 fetchOpenAiModels', () => {
  it('标准 /models 返回：去重、URL 去尾斜杠、对话模型排在 embedding 类之前', async () => {
    let calledUrl = '';
    let authHeader: string | null = null;
    const mockFetch = (async (url: unknown, init?: RequestInit) => {
      calledUrl = String(url);
      const headers = (init?.headers || {}) as Record<string, string>;
      authHeader = headers.Authorization || null;
      return new Response(
        JSON.stringify({
          data: [
            { id: 'text-embedding-3-small' },
            { id: 'deepseek-chat' },
            { id: 'zeta-model' },
            { id: 'deepseek-chat' },
            { id: 'bge-m3' },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }) as unknown as typeof fetch;

    const res = await fetchOpenAiModels('https://api.example.com/v1/', 'sk-test-key', mockFetch);
    expect(res.ok).toBe(true);
    expect(calledUrl).toBe('https://api.example.com/v1/models');
    expect(authHeader).toBe('Bearer sk-test-key');
    // 去重后 4 个；对话模型在前，bge/embedding 排后
    expect(res.models).toEqual(['deepseek-chat', 'zeta-model', 'bge-m3', 'text-embedding-3-small']);
  });

  it('无 API Key 时不带 Authorization 头，并兼容 Ollama 风格 models[].name 返回', async () => {
    let authHeader: string | null = null;
    const mockFetch = (async (_url: unknown, init?: RequestInit) => {
      const headers = (init?.headers || {}) as Record<string, string>;
      authHeader = headers.Authorization || null;
      return new Response(JSON.stringify({ models: [{ name: 'qwen2.5:7b' }, { name: 'llama3.2:latest' }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as unknown as typeof fetch;

    const res = await fetchOpenAiModels('http://localhost:11434/v1', '', mockFetch);
    expect(res.ok).toBe(true);
    expect(authHeader).toBeNull();
    expect(res.models).toEqual(['llama3.2:latest', 'qwen2.5:7b']);
  });

  it('401 鉴权失败返回友好中文提示，且错误详情不泄露 Key', async () => {
    const mockFetch = (async () => new Response('Invalid key sk-secret-123', { status: 401 })) as unknown as typeof fetch;
    const res = await fetchOpenAiModels('https://api.deepseek.com/v1', 'sk-secret-123', mockFetch);
    expect(res.ok).toBe(false);
    expect(res.message).toContain('鉴权失败');
    expect(res.message).not.toContain('sk-secret-123');
  });

  it('Base URL 为空或网络异常时返回错误对象而不抛异常', async () => {
    const r1 = await fetchOpenAiModels('   ', 'k');
    expect(r1.ok).toBe(false);

    const mockFetch = (async () => {
      throw new Error('connect ECONNREFUSED');
    }) as unknown as typeof fetch;
    const r2 = await fetchOpenAiModels('http://127.0.0.1:59999/v1', '', mockFetch);
    expect(r2.ok).toBe(false);
    expect(r2.message).toContain('连接模型接口异常');
  });
});
