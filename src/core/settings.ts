import fs from 'node:fs';
import type { AppSettings, SettingsUpdateInput } from '../shared/types';
import { SETTINGS_PATH } from './config';

interface StoredSettings {
  githubToken: string;
  llmBaseUrl: string;
  llmApiKey: string;
  llmModel: string;
  llmAutoGenerate: boolean;
  autoCollectOnStartup: boolean;
  dailyCronTime: string;
  fetchProfile: string; // 空字符串 = 使用 domains.json 中的 activeProfile
  timezone: string;
}

const DEFAULT_SETTINGS: StoredSettings = {
  githubToken: '',
  llmBaseUrl: 'https://api.deepseek.com/v1',
  llmApiKey: '',
  llmModel: 'deepseek-chat',
  llmAutoGenerate: true,
  autoCollectOnStartup: true,
  dailyCronTime: '08:00',
  fetchProfile: '',
  timezone: 'Asia/Shanghai',
};

export function maskSecret(secret: string): string {
  const s = secret.trim();
  if (!s) return '';
  if (s.length <= 8) return '••••••••';
  return `${s.slice(0, 3)}••••${s.slice(-4)}`;
}

export class SettingsManager {
  private filePath: string;
  private cache: StoredSettings | null = null;
  private explicitKeys = new Set<string>();

  constructor(filePath: string = SETTINGS_PATH) {
    this.filePath = filePath;
  }

  load(): StoredSettings {
    if (this.cache) return this.cache;
    let stored: Partial<StoredSettings> = {};
    try {
      if (fs.existsSync(this.filePath)) {
        stored = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
      }
    } catch (err) {
      console.warn('[settings] 读取本地设置失败，使用默认设置:', (err as Error).message);
    }
    this.explicitKeys = new Set(Object.keys(stored));
    this.cache = { ...DEFAULT_SETTINGS, ...stored };
    return this.cache!;
  }

  save(next: StoredSettings): void {
    fs.mkdirSync(require_dir(this.filePath), { recursive: true });
    const tmp = this.filePath + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(next, null, 2), 'utf8');
    fs.renameSync(tmp, this.filePath);
    this.cache = next;
    for (const k of Object.keys(next)) this.explicitKeys.add(k);
  }

  getEffectiveGithubToken(): string {
    const s = this.load();
    return s.githubToken.trim() || (process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '').trim();
  }

  getEffectiveLlmConfig(): { baseUrl: string; apiKey: string; model: string; autoGenerate: boolean } {
    const s = this.load();
    // 网页设置里显式保存过的值优先；未显式保存的字段优先读取环境变量（兼容 GitHub Actions Secrets）
    const baseUrl =
      this.explicitKeys.has('llmBaseUrl') && s.llmBaseUrl
        ? s.llmBaseUrl
        : (process.env.LLM_BASE_URL || s.llmBaseUrl || '').trim();
    const model =
      this.explicitKeys.has('llmModel') && s.llmModel
        ? s.llmModel
        : (process.env.LLM_MODEL || s.llmModel || '').trim() || 'deepseek-chat';
    return {
      baseUrl: baseUrl.replace(/\/+$/, ''),
      apiKey: s.llmApiKey.trim() || (process.env.LLM_API_KEY || '').trim(),
      model,
      autoGenerate: s.llmAutoGenerate,
    };
  }

  getDailyCronTime(): string {
    const t = this.load().dailyCronTime || '08:00';
    return /^\d{2}:\d{2}$/.test(t) ? t : '08:00';
  }

  getFetchProfileOverride(): string {
    return this.load().fetchProfile || '';
  }

  getTimezone(): string {
    return this.load().timezone || 'Asia/Shanghai';
  }

  toPublic(): AppSettings {
    const s = this.load();
    const effectiveToken = this.getEffectiveGithubToken();
    const effectiveLlm = this.getEffectiveLlmConfig();
    const hasFileToken = Boolean(s.githubToken.trim());
    return {
      githubTokenConfigured: Boolean(effectiveToken),
      githubTokenMasked: effectiveToken ? maskSecret(effectiveToken) + (hasFileToken ? '' : ' (来自环境变量)') : '',
      llmBaseUrl: s.llmBaseUrl,
      llmApiKeyConfigured: Boolean(effectiveLlm.apiKey),
      llmApiKeyMasked: effectiveLlm.apiKey ? maskSecret(effectiveLlm.apiKey) : '',
      llmModel: s.llmModel,
      llmAutoGenerate: s.llmAutoGenerate,
      autoCollectOnStartup: s.autoCollectOnStartup,
      dailyCronTime: s.dailyCronTime,
      fetchProfile: s.fetchProfile || 'balanced',
      timezone: s.timezone,
    };
  }

  update(input: SettingsUpdateInput): AppSettings {
    const current = this.load();
    const next: StoredSettings = { ...current };

    if (input.clearGithubToken) next.githubToken = '';
    if (typeof input.githubToken === 'string' && input.githubToken.trim() && !input.githubToken.includes('••••')) {
      next.githubToken = input.githubToken.trim();
    }

    if (typeof input.llmBaseUrl === 'string') next.llmBaseUrl = input.llmBaseUrl.trim();
    if (input.clearLlmApiKey) next.llmApiKey = '';
    if (typeof input.llmApiKey === 'string' && input.llmApiKey.trim() && !input.llmApiKey.includes('••••')) {
      next.llmApiKey = input.llmApiKey.trim();
    }
    if (typeof input.llmModel === 'string') next.llmModel = input.llmModel.trim();
    if (typeof input.llmAutoGenerate === 'boolean') next.llmAutoGenerate = input.llmAutoGenerate;
    if (typeof input.autoCollectOnStartup === 'boolean') next.autoCollectOnStartup = input.autoCollectOnStartup;
    if (typeof input.dailyCronTime === 'string' && /^\d{2}:\d{2}$/.test(input.dailyCronTime.trim())) {
      const [hh, mm] = input.dailyCronTime.trim().split(':').map(Number);
      if (hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59) next.dailyCronTime = input.dailyCronTime.trim();
    }
    if (typeof input.fetchProfile === 'string') next.fetchProfile = input.fetchProfile.trim();

    this.save(next);
    return this.toPublic();
  }
}

function require_dir(filePath: string): string {
  const idx = Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\'));
  return idx >= 0 ? filePath.slice(0, idx) : '.';
}

export const settingsManager = new SettingsManager();
