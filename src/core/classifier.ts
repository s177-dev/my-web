import type { DomainRule, DomainsConfigFile, GlobalRules } from '../shared/types';

export interface ClassifiableRepo {
  name: string;
  fullName: string;
  description: string;
  topics: string[];
  language?: string | null;
  archived?: boolean;
  fork?: boolean;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const boundaryRegexCache = new Map<string, RegExp>();

/**
 * 构造安全的词边界正则：避免把 "said" 匹配成 "ai"，把 "language" 匹配成 "go" 等。
 * 对首/尾非字母数字的关键词（如 c++、next.js）只在外侧是字母数字的一端加边界限制。
 */
export function keywordToRegExp(keyword: string): RegExp {
  const key = keyword.trim().toLowerCase();
  const cached = boundaryRegexCache.get(key);
  if (cached) return cached;
  const escaped = escapeRegExp(key);
  const firstChar = key[0] || '';
  const lastChar = key[key.length - 1] || '';
  const prefix = /[a-z0-9]/.test(firstChar) ? '(?<![a-z0-9])' : '';
  const suffix = /[a-z0-9]/.test(lastChar) ? '(?![a-z0-9])' : '';
  const re = new RegExp(`${prefix}${escaped}${suffix}`, 'i');
  boundaryRegexCache.set(key, re);
  return re;
}

export function containsKeyword(textLower: string, keywordLower: string): boolean {
  if (!keywordLower) return false;
  if (!textLower.includes(keywordLower)) return false; // includes 快速预筛
  return keywordToRegExp(keywordLower).test(textLower);
}

export function isBlacklistedRepo(fullName: string, rules: GlobalRules): boolean {
  const lower = fullName.toLowerCase();
  return (rules.blacklistRepos || []).some((item) => item.trim().toLowerCase() === lower);
}

export function isResourceRepo(repo: ClassifiableRepo, rules: GlobalRules): boolean {
  const fullLower = repo.fullName.toLowerCase();
  const whitelist = (rules.whitelistRepos || []).map((r) => r.trim().toLowerCase());
  if (whitelist.includes(fullLower)) return false; // 白名单豁免

  if (!rules.filterResourceRepos) return false;

  const topics = new Set((repo.topics || []).map((t) => t.toLowerCase()));
  for (const badTopic of rules.resourceTopics || []) {
    if (topics.has(badTopic.toLowerCase())) return true;
  }

  const nameLower = repo.name.toLowerCase();
  for (const pattern of rules.resourceNamePatterns || []) {
    try {
      if (new RegExp(pattern, 'i').test(nameLower)) return true;
    } catch {
      // 忽略配置里写错的正则，不中断整体采集
    }
  }

  const descLower = (repo.description || '').toLowerCase();
  for (const pattern of rules.resourceDescriptionPatterns || []) {
    if (descLower.includes(pattern.toLowerCase())) return true;
  }

  return false;
}

export function isExcludedStatus(repo: ClassifiableRepo, rules: GlobalRules): boolean {
  if (isBlacklistedRepo(repo.fullName, rules)) return true;
  if (rules.excludeArchived && repo.archived) return true;
  if (rules.excludeForks && repo.fork) return true;
  return false;
}

export function matchDomainIds(repo: ClassifiableRepo, domains: DomainRule[]): string[] {
  const topicsSet = new Set((repo.topics || []).map((t) => t.toLowerCase()));
  const textLower = `${repo.name.replace(/[-_]/g, ' ')} ${repo.name} ${(repo.description || '').toLowerCase()}`.toLowerCase();
  // name 里的 - 和 _ 替换成空格，让 "llm-tool" 也能命中 "llm" 词边界（- 本身已经是非字母数字边界，这里同时保留原名兼容连写）
  const result: string[] = [];

  for (const d of domains) {
    if (!d.enabled) continue;

    let topicHit = false;
    for (const t of d.matchTopics) {
      if (topicsSet.has(t.toLowerCase())) {
        topicHit = true;
        break;
      }
    }

    let keywordHit = false;
    if (!topicHit) {
      for (const kw of d.matchKeywords) {
        if (containsKeyword(textLower, kw.toLowerCase())) {
          keywordHit = true;
          break;
        }
      }
    }

    if (topicHit || keywordHit) {
      const excluded = (d.excludeKeywords || []).some((kw) => containsKeyword(textLower, kw.toLowerCase()));
      if (!excluded) result.push(d.id);
    }
  }

  return result;
}

export function classifyRepo(repo: ClassifiableRepo, config: DomainsConfigFile) {
  return {
    domains: matchDomainIds(repo, config.domains),
    isResource: isResourceRepo(repo, config.globalRules),
  };
}
