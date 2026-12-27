export interface DomainRule {
  id: string;
  name: string;
  icon: string;
  enabled: boolean;
  hotQueries: string[];
  matchTopics: string[];
  matchKeywords: string[];
  excludeKeywords?: string[];
}

export interface FetchProfile {
  minHotStars: number;
  minRisingStars: number;
  risingDays: number;
  hotPagesPerQuery: number;
  risingGlobalPages: number;
  minRisingPerDomain: number;
}

export interface FetchConfig {
  activeProfile: 'light' | 'balanced' | 'deep' | string;
  profiles: Record<string, FetchProfile>;
}

export interface GlobalRules {
  excludeArchived: boolean;
  excludeForks: boolean;
  filterResourceRepos: boolean;
  resourceTopics: string[];
  resourceNamePatterns: string[];
  resourceDescriptionPatterns: string[];
  whitelistRepos: string[];
  blacklistRepos: string[];
}

export interface DomainsConfigFile {
  fetchConfig: FetchConfig;
  globalRules: GlobalRules;
  domains: DomainRule[];
}

export interface RepoRecord {
  id: number; // GitHub numeric repo id
  owner: string;
  name: string;
  fullName: string;
  htmlUrl: string;
  description: string;
  summaryZh: string | null;
  language: string | null;
  topics: string[];
  stars: number;
  forks: number;
  createdAt: string;
  pushedAt: string;
  updatedAt: string;
  defaultBranch: string;
  archived: boolean;
  fork: boolean;
  ownerAvatar: string;
  domains: string[]; // 匹配到的领域 id 列表
  isResource: boolean; // 是否被判定为资源合集类仓库
  matchedInRisingPool: boolean;
  lastSeenAt: string;
}

export type GrowthPeriod = 'day' | 'week' | 'month';
export type BoardKind = 'stars' | 'growth';
export type ScopeKey = 'all' | string; // 'all' 或领域 id

export interface RankItem {
  rank: number;
  repo: RepoRecord;
  stars: number; // 该榜单对应基准日期的总 star（最新日期则为当前总 star）
  delta: number | null; // 增长数（高 Star 榜为 null）
  daysDiff: number | null; // 实际间隔天数（如日增隔了 3 天则为 3）
  dailyAvgDelta: number | null; // 按日均折算的增量（daysDiff > 0 时有值）
  periodLabel: string; // 例如 "+1,234" 的说明标签或 "近3天累计"
  sparkline: { date: string; stars: number }[]; // 截止榜单日期往前最多 14 个快照点
  isBookmarked: boolean;
  note?: string | null;
  isNewRisingFallback?: boolean; // 是否处于新星过渡模式
}

export interface BoardMeta {
  scope: ScopeKey;
  kind: BoardKind;
  period: GrowthPeriod;
  targetDate: string | null; // 用户请求的回看日期，null 表示最新
  actualDate: string | null; // 实际使用的快照日期（或最新更新日期）
  baseDate: string | null; // 增长榜的基准快照日期
  daysDiff: number | null;
  isHistorical: boolean;
  fallbackNotice: string | null; // 非空时提示日期回退或数据积累说明
  isRisingFallback: boolean; // 是否使用了新星过渡
  isPartialWeekOrMonth: boolean; // 周/月增是否还在积累期
  totalCandidates: number; // 当前筛选条件下的候选数（Top N 截断前）
  lastCollectedAt: string | null;
  latestSnapshotDate: string | null;
  earliestSnapshotDate: string | null;
}

export interface BoardResponse {
  meta: BoardMeta;
  items: RankItem[];
}

export interface DomainSummary {
  id: string;
  name: string;
  icon: string;
  enabled: boolean;
  repoCount: number;
}

export interface OverviewResponse {
  domains: DomainSummary[];
  latestSnapshotDate: string | null;
  earliestSnapshotDate: string | null;
  availableDates: string[]; // 有快照数据的日期列表（降序）
  totalRepos: number;
  lastCollectedAt: string | null;
  bookmarkCount: number;
  hasAnyData: boolean;
}

export interface CollectionProgress {
  running: boolean;
  trigger: 'manual' | 'cron' | 'startup' | 'cli' | null;
  startedAt: string | null;
  finishedAt: string | null;
  stage: string; // 当前阶段说明
  currentStep: number;
  totalSteps: number;
  percent: number;
  fetchedRepos: number;
  errors: string[];
  summary: string | null;
  nextManualAllowedAt: string | null; // 手动全量冷却截止时间
  tokenConfigured: boolean;
}

export interface AppSettings {
  githubTokenConfigured: boolean;
  githubTokenMasked: string;
  llmBaseUrl: string;
  llmApiKeyConfigured: boolean;
  llmApiKeyMasked: string;
  llmModel: string;
  llmAutoGenerate: boolean;
  autoCollectOnStartup: boolean;
  dailyCronTime: string; // "HH:mm" Asia/Shanghai
  fetchProfile: string;
  timezone: string;
}

export interface SettingsUpdateInput {
  githubToken?: string; // 传空字符串表示清除；不传或传脱敏占位表示不改
  clearGithubToken?: boolean;
  llmBaseUrl?: string;
  llmApiKey?: string;
  clearLlmApiKey?: boolean;
  llmModel?: string;
  llmAutoGenerate?: boolean;
  autoCollectOnStartup?: boolean;
  dailyCronTime?: string;
  fetchProfile?: string;
}

export interface BookmarkItem {
  repo: RepoRecord;
  note: string;
  bookmarkedAt: string;
  currentStars: number;
  deltaDay: number | null;
  deltaWeek: number | null;
  sparkline: { date: string; stars: number }[];
}

export interface ReadmeResponse {
  markdown: string;
  sourceUrl: string;
  fromCache: boolean;
  cachedAt: string;
}
