export interface FetchModelsResult {
  ok: boolean;
  models: string[];
  message: string;
}

// 非文本对话类模型关键词（排到列表末尾，避免用户误选 embedding/rerank/绘图模型做文本总结）
const NON_CHAT_PATTERN = /embed|embedding|bge-|rerank|tts|whisper|dall-e|diffusion|image|vision-audio|moderation|speech/i;

/**
 * 调用 OpenAI 兼容的 GET {baseUrl}/models 拉取模型列表。
 * 兼容标准 OpenAI `{ data: [{ id }] }` 与 Ollama 风格 `{ models: [{ name }] }`。
 */
export async function fetchOpenAiModels(
  rawBaseUrl: string,
  apiKey: string,
  fetchImpl: typeof fetch = fetch,
): Promise<FetchModelsResult> {
  const baseUrl = (rawBaseUrl || '').trim().replace(/\/+$/, '');
  const key = (apiKey || '').trim();

  if (!baseUrl) {
    return { ok: false, models: [], message: '请先填写 Base URL（例如 https://api.deepseek.com/v1 或 http://localhost:11434/v1）。' };
  }

  let endpoint: string;
  try {
    endpoint = new URL(`${baseUrl}/models`).href;
  } catch {
    return { ok: false, models: [], message: `Base URL 格式不正确：${baseUrl}` };
  }

  const headers: Record<string, string> = {
    Accept: 'application/json',
    'User-Agent': 'github-star-rankings-local-app',
  };
  if (key) headers.Authorization = `Bearer ${key}`;

  try {
    const res = await fetchImpl(endpoint, {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(15000),
    });

    const text = await res.text().catch(() => '');
    if (!res.ok) {
      // 避免错误响应里回显密钥片段
      const safeText = key ? text.split(key).join('***') : text;
      if (res.status === 401 || res.status === 403) {
        return { ok: false, models: [], message: `鉴权失败 (HTTP ${res.status})：该接口要求有效的 API Key，请先填写或检查 Key 是否正确。` };
      }
      return {
        ok: false,
        models: [],
        message: `获取模型列表失败 (HTTP ${res.status})：${safeText.slice(0, 140) || '接口未返回详情'}`,
      };
    }

    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      return { ok: false, models: [], message: '接口返回的不是有效 JSON，请确认 Base URL 指向 OpenAI 兼容的 /v1 根路径。' };
    }

    const obj = (data || {}) as { data?: unknown; models?: unknown };
    let rawList: unknown[] = [];
    if (Array.isArray(obj.data)) rawList = obj.data;
    else if (Array.isArray(obj.models)) rawList = obj.models;

    const ids = new Set<string>();
    for (const item of rawList) {
      if (typeof item === 'string') {
        if (item.trim()) ids.add(item.trim());
      } else if (item && typeof item === 'object') {
        const it = item as { id?: unknown; name?: unknown };
        const id = typeof it.id === 'string' ? it.id : typeof it.name === 'string' ? it.name : '';
        if (id && id.trim()) ids.add(id.trim());
      }
    }

    const models = Array.from(ids).sort((a, b) => {
      const aNon = NON_CHAT_PATTERN.test(a) ? 1 : 0;
      const bNon = NON_CHAT_PATTERN.test(b) ? 1 : 0;
      if (aNon !== bNon) return aNon - bNon; // 文本对话模型排前面，embedding/绘图类排后
      return a.localeCompare(b);
    });

    if (models.length === 0) {
      return { ok: false, models: [], message: '接口请求成功，但没有解析到任何模型条目（返回格式可能不是标准 /models）。' };
    }

    return { ok: true, models, message: `成功拉取到 ${models.length} 个模型，可直接在下拉框中选择。` };
  } catch (err) {
    const e = err as Error & { name?: string };
    const reason = e.name === 'TimeoutError' || e.name === 'AbortError' ? '请求超时（15秒），请检查网络或 Base URL' : e.message;
    return { ok: false, models: [], message: `连接模型接口异常：${reason}` };
  }
}
