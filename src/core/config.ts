import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DomainsConfigFile, FetchProfile } from '../shared/types';

export const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const DOMAINS_CONFIG_PATH = path.join(PROJECT_ROOT, 'config', 'domains.json');
export const DATA_DIR = path.join(PROJECT_ROOT, 'data');
export const DB_PATH = path.join(DATA_DIR, 'app.db');
export const SETTINGS_PATH = path.join(DATA_DIR, 'settings.json');

/** 轻量 .env 读取：不覆盖已有的 process.env */
export function loadDotEnv(): void {
  const envPath = path.join(PROJECT_ROOT, '.env');
  if (!fs.existsSync(envPath)) return;
  try {
    const content = fs.readFileSync(envPath, 'utf8');
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq <= 0) continue;
      const key = line.slice(0, eq).trim();
      let value = line.slice(eq + 1).trim();
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
        value = value.slice(1, -1);
      }
      if (!(key in process.env)) process.env[key] = value;
    }
  } catch (err) {
    console.warn('[config] 读取 .env 失败:', (err as Error).message);
  }
}

loadDotEnv();

let cachedConfig: DomainsConfigFile | null = null;
let cachedMtime = 0;

export function loadDomainsConfig(forceReload = false): DomainsConfigFile {
  const stat = fs.statSync(DOMAINS_CONFIG_PATH);
  if (!forceReload && cachedConfig && stat.mtimeMs === cachedMtime) {
    return cachedConfig;
  }
  const raw = fs.readFileSync(DOMAINS_CONFIG_PATH, 'utf8');
  const parsed = JSON.parse(raw) as DomainsConfigFile;
  validateDomainsConfig(parsed);
  cachedConfig = parsed;
  cachedMtime = stat.mtimeMs;
  return parsed;
}

export function saveDomainsConfig(config: DomainsConfigFile): void {
  validateDomainsConfig(config);
  const tmp = DOMAINS_CONFIG_PATH + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(config, null, 2), 'utf8');
  fs.renameSync(tmp, DOMAINS_CONFIG_PATH);
  cachedConfig = config;
  cachedMtime = fs.statSync(DOMAINS_CONFIG_PATH).mtimeMs;
}

export function validateDomainsConfig(config: DomainsConfigFile): void {
  if (!config || !Array.isArray(config.domains) || config.domains.length === 0) {
    throw new Error('domains 配置不能为空');
  }
  const ids = new Set<string>();
  for (const d of config.domains) {
    if (!d.id || !/^[a-z0-9_-]+$/i.test(d.id)) throw new Error(`非法领域 id: ${d.id}`);
    if (ids.has(d.id)) throw new Error(`领域 id 重复: ${d.id}`);
    ids.add(d.id);
    if (!d.name) throw new Error(`领域 ${d.id} 缺少名称`);
    d.icon = d.icon || '📦';
    d.hotQueries = Array.isArray(d.hotQueries) ? d.hotQueries.filter(Boolean) : [];
    d.matchTopics = Array.isArray(d.matchTopics) ? d.matchTopics.map((t) => t.toLowerCase()) : [];
    d.matchKeywords = Array.isArray(d.matchKeywords) ? d.matchKeywords.map((k) => k.toLowerCase()) : [];
  }
  if (!config.fetchConfig?.profiles || Object.keys(config.fetchConfig.profiles).length === 0) {
    throw new Error('fetchConfig.profiles 配置无效');
  }
  if (!config.fetchConfig.profiles[config.fetchConfig.activeProfile]) {
    config.fetchConfig.activeProfile = Object.keys(config.fetchConfig.profiles)[0];
  }
}

export function getActiveFetchProfile(config = loadDomainsConfig(), overrideProfile?: string): FetchProfile {
  const key = overrideProfile || config.fetchConfig.activeProfile;
  return config.fetchConfig.profiles[key] || config.fetchConfig.profiles.balanced || Object.values(config.fetchConfig.profiles)[0];
}
