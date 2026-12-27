# StarScope 星榜 · GitHub 多领域 Star 榜单

一个运行在本地、可平滑迁移到免费静态托管的 GitHub 开源项目榜单应用：

- **核心榜单**：高 Star 总榜 + Star 增长榜（内分 **日增 / 周增 / 月增** 切换）。
- **范围覆盖**：`全站总榜`（跨领域合并去重）+ **10 个默认技术领域分榜**，每个范围都有完整的高 Star 榜和增长榜。
- **5 项增值功能**：
  1. 近 14 个快照点 Star 增长迷你走势图（零依赖内联 SVG，悬停看每日精确数值）
  2. AI 中文一句话简介（可选配 OpenAI 兼容 Key，后台闲时自动生成并永久缓存）
  3. 历史日期榜单回看（基于本地每日快照，零额外 API 请求）
  4. 网页内嵌查看 README 抽屉（优先直连 `raw.githubusercontent.com` 不占 API 额度，自动改写相对图片防裂图）
  5. 收藏夹「我的关注」（支持备注、跨天增量追踪、掉出候选池仍定点补刷 Star）

---

## 一、本地快速开始（方案 2）

### 环境要求
- **Node.js ≥ 22.5**（推荐本机已装的 **Node 24**，内置 `node:sqlite`，无需 C++ 编译、无需装 Python）
- **pnpm 11**（本机已装 11.22.0）

### 日常使用（单端口模式，推荐）
```bash
pnpm install
pnpm build
pnpm start
```
启动后看终端打印的访问地址，默认是 **`http://localhost:32100`**（若端口被其他软件占用，会自动顺延到下一个空闲端口并在终端明确打印）。

- 默认开启「**开机自动补抓**」：启动 15 秒后若发现今天还没有完整采集记录，会自动在后台开始今日采集，无需手动点按钮。
- 也可以随时点击网页右上角的「**立即更新**」按钮手动触发。

### 开发模式（前后端热更新）
```bash
pnpm dev
```
浏览器访问 Vite 开发地址 `http://localhost:5173`（`/api` 已自动代理到后端默认端口 `32100`；若你通过环境变量 `PORT` 自定义了后端端口，把 `vite.config.ts` 中的 `proxy` target 同步改成对应端口即可）。

---

## 二、GitHub Token 与限速说明（重要）

GitHub 对未认证请求的限流很严格（按出口 IP 共享计算）：

| 接口 | 无 Token 限制 | 有 Token 限制 | 本项目怎么用 |
|---|---|---|---|
| Search 搜索接口 | 10 次/分钟 | 30 次/分钟 | **榜单采集全部走这里**（自带 star/描述/topics/语言/推送时间，无需逐仓库查详情）。无 Token 内置每分钟 ≤8.5 次限速与随机抖动，有 Token 每分钟 ≤25 次 |
| Core 普通接口 | 60 次/小时（共享出口 IP 常被别人耗尽） | 5000 次/小时 | 仅用于收藏项目定点补刷与 README 兜底。**内置 `core.remaining` 额度保护**，剩余不足时自动跳过绝不硬撞 403 |
| `/rate_limit` 额度查询 | 不消耗配额 | 不消耗配额 | 每次采集前校准 GitHub 服务器时钟与读取额度 |
| `raw.githubusercontent.com` | 不限 API 配额 | 不限 API 配额 | **README 优先直连这里**，零 Token 也能随便看 README |

- **无 Token 均衡档**：约 50~56 次 Search，预计 **5~8 分钟** 跑完首轮，候选池 4,000~6,000 个项目；手动刷新冷却 10 分钟。
- **有 Token 均衡档**：预计 **1~2 分钟** 跑完；手动刷新冷却缩短至 2 分钟。
- 若 Token 填错被 GitHub 返回 `401`：客户端会自动降级为无 Token 限速模式继续运行，并在进度提示中告知，不会卡死。

**如何免费申请 Token（无需任何权限勾选）**：
打开 https://github.com/settings/tokens → Generate new token (classic) → 备注随便填（如 `star-rankings`），**Expiration 按喜好选择，Scopes 一个都不用勾**（读取公开仓库数据不需要任何 scope）→ 生成后在网页左下角「**设置**」里粘贴并点「测试连接」→ 保存。
Token 只保存在你本机的 `data/settings.json` 中（已在 `.gitignore` 中排除，不会提交到 Git），接口返回给浏览器时一律脱敏为 `ghp••••xxxx`。

**配置 AI 中文简介（一键获取模型）**：
在网页「设置」→「AI 中文一句话简介」中填好 `Base URL`（如 DeepSeek 的 `https://api.deepseek.com/v1` 或本地 Ollama 的 `http://localhost:11434/v1`）和 `API Key` 后，点「模型名称」旁的「**获取模型**」按钮，程序会调用 OpenAI 兼容的 `GET {Base URL}/models` 拉取模型列表并自动切换为**下拉选择框**（对话模型排在前面，embedding/rerank/绘图模型自动排到末尾；同时兼容 Ollama 返回格式）。也可以随时点右上角「手动输入」切回手填，或点「测试 LLM」验证连通后保存。

---

## 三、榜单口径与默认规则

1. **快照差值**：GitHub 官方没有“昨日新增 star”接口，本项目每天按自然日（`Asia/Shanghai`，`YYYY-MM-DD`）存快照。
   - 同一天内无论手动刷新几次、定时跑几次，都是**覆盖更新今天这一天的快照**，不会产生重复数据点。
   - 日增 = `今日快照 star - 昨日快照 star`。
2. **漏抓诚实提示**：若昨天电脑关机漏抓，基准日自动取最近一个有快照的日期，明确提示「为距 XX 的 N 天累计增长」，并提供「**按日均排序**」切换按钮。
3. **周增 / 月增**：满周期时取最接近 7 天 / 30 天前的快照；刚上线数据积累不足时按已积累天数计算并标注「数据积累中」。
4. **新星过渡**：上线第一天只有 1 天快照、没有历史差值时，增长榜自动用「近 90 天创建的高星新星（按总 Star 排序）」过渡补位并明确标注「新星过渡中」，不编造虚假的日增数字；积累出昨日快照后自动切回真实日增。
5. **资源合集过滤**：默认过滤 `awesome-*`、书籍、面试题、教程合集、dotfiles 等非软件仓库，同时默认排除 `fork` 和已归档 `archived` 仓库。顶部「**包含资源合集**」开关可随时查看它们。
6. **跨领域归属与总榜去重**：一个项目符合多个领域规则时可同时出现在多个领域分榜中；在「全站总榜」中按项目 ID 合并去重只出现一次。
7. **领域规则自定义**：左下角「**领域规则配置**」支持可视化编辑或 JSON 编辑（也可直接改 `config/domains.json`），支持启停领域、新增领域、改匹配 topics/关键词/查询槽位、配置黑白名单。**保存后立即对本地库存项目重新分类，无需重新抓取**。
8. **抓取档位**：设置页可切换 `轻量快刷档（light）` / `均衡档（balanced，默认）` / `深度大池档（deep）`，参数在 `config/domains.json` 的 `fetchConfig` 中均可自行微调。

---

## 四、常用命令

| 命令 | 说明 |
|---|---|
| `pnpm start` | 启动生产模式后端（同时托管 `dist/web` 前端，单端口运行） |
| `pnpm dev` | 开发模式（同时起后端 tsx watch 与前端 Vite） |
| `pnpm build` | 构建前端到 `dist/web` |
| `pnpm collect` | 独立运行一轮采集（不启动 Web 服务也能抓），支持 `--profile=light\|balanced\|deep`、`--max-pages=N`、`--export-static`、`--skip-ai` |
| `pnpm snapshots:import` | 把 `snapshots/*.json` 历史快照分片导入本地 SQLite |
| `pnpm snapshots:export` | 把最新一天快照导出为 `snapshots/YYYY-MM-DD.json` |
| `pnpm test` | 运行 Vitest 单元测试与内存库 API 测试 |
| `pnpm typecheck` | TypeScript 类型检查 |

---

## 五、方案 1 迁移指南：GitHub Actions 定时采集 + 免费静态托管（公网永久在线）

> 这是你第一轮选择的演进目标：「先做本地（方案 2），做完后告诉我怎么实现方案 1」。
> 项目从架构上已经做好了全部解耦和工具预留，**下面工作流和脚本都已为你写好，你不需要重写代码，只需按步骤在 GitHub 上点几下即可上线**。

### 1. 原理与架构解耦点

```
GitHub Actions 定时器（每天 UTC 00:00 = 北京时间 08:00）
  └─ 恢复历史快照分片：pnpm run snapshots:import   （从仓库 snapshots/*.json 导入 SQLite，无需提交二进制 db）
  └─ 云端高速采集：pnpm run collect -- --export-static （自动使用 Actions 内置 GITHUB_TOKEN，约 1~2 分钟跑完）
       ├─ 生成今日增量分片 snapshots/YYYY-MM-DD.json（纯文本小文件，历史分片永不变，仓库永不膨胀）
       ├─ 后台生成 AI 中文简介（若 Secrets 配了 LLM Key，在云端生成写进 JSON，Key 绝不进前端！）
       └─ 导出各榜静态 JSON 到 public/data/（boards/*.json + history/日期/*.json + manifest.json）
  └─ 提交 snapshots/ 与 public/data/ 回仓库（git push）
  └─ 构建纯静态前端：VITE_DATA_MODE=static pnpm run build → 输出 dist/web/（Vite 自动把 public/data 打包进去）
  └─ 官方 Actions 自动部署到 GitHub Pages：https://<用户名>.github.io/<仓库名>/
```

**代码里已经做好的解耦**（无需修改）：
- `src/core/` 采集、计算、AI 全部不依赖 Web 框架，`scripts/collect.ts` 可在任何无头环境独立执行。
- 前端所有数据请求走 `src/web/services/dataProvider.ts`，构建时 `VITE_DATA_MODE=static` 自动切换为读取静态 JSON；收藏夹自动改用浏览器 `localStorage`，README 前端直连 `raw.githubusercontent.com`。
- `vite.config.ts` 已设 `base: './'`，部署在 GitHub Pages 的 `/<仓库名>/` 子路径下不会丢 CSS/JS。
- `pnpm-workspace.yaml` 已声明 `allowBuilds: { esbuild: true }`，CI 里 `pnpm install` 不会因 pnpm 11 严格构建审批而报错退出。
- `.github/workflows/daily-collect.yml` 已写好完整流程（定时、手动触发、写权限声明、Pages 部署）。

### 2. 手把手上线步骤（约 5 分钟操作 + 首次云端跑约 3 分钟）

#### 第 1 步：把项目推到你自己的 GitHub 仓库
在 `github-star-rankings` 目录下执行（先把 `YOUR_USERNAME` 换成你的 GitHub 用户名，可建**私有仓库**，Pages 私有仓库免费账号也能用）：

```bash
git init
git add .
git commit -m "feat: GitHub multi-domain star rankings"
git branch -M main
git remote add origin https://github.com/YOUR_USERNAME/github-star-rankings.git
git push -u origin main
```
> 安全提示：`.gitignore` 已排除 `data/`（你的本地数据库和存有 Token 的 `settings.json`）和 `.env`，放心推送，密钥不会上传。

#### 第 2 步：开启 GitHub Pages（GitHub Actions 部署源）
1. 打开你的 GitHub 仓库网页 → 顶部 **Settings**（设置）。
2. 左侧菜单找到 **Pages**。
3. 在 **Build and deployment** 区域，把 **Source** 下拉框从 `Deploy from a branch` 改为 **`GitHub Actions`**。

#### 第 3 步（可选）：配置云端 AI 中文简介的 Key
如果想让公网榜单也显示中文一句话简介：
1. 仓库 **Settings** → 左侧 **Secrets and variables** → **Actions**。
2. 点 **New repository secret**，分别添加（只加 API Key 时其余可不加，默认走 DeepSeek）：
   - `LLM_API_KEY`：你的模型 API Key（如 DeepSeek 的 `sk-...`）
   - `LLM_BASE_URL`：接口地址（如 `https://api.deepseek.com/v1`）
   - `LLM_MODEL`：模型名（如 `deepseek-chat`）
> 这些 Secrets 只在 GitHub Actions 云端运行时注入采集进程，生成结果写进静态 JSON，网页源码里**完全看不到你的 Key**，绝对安全。

#### 第 4 步：手动触发第一次云端采集并上线
1. 仓库顶部点 **Actions** 标签。
2. 左侧工作流列表选择 **`Daily Star Collect & Deploy`**。
3. 右侧点 **Run workflow** 按钮（Branch 保持 `main`）→ 再点绿色 **Run workflow** 确认。
4. 等待约 3~6 分钟跑完（首次任务包含全量采集 + 可选 AI 简介 + Pages 部署）。工作流变绿勾后，访问：
   **`https://<你的GitHub用户名>.github.io/<仓库名>/`**
   即可在公网打开你的榜单！以后每天北京时间早上 08:00 自动更新，你的电脑关机也不受影响。

#### 第 5 步（可选）：本地同步云端帮你攒的历史快照
云端每天提交在 `snapshots/` 目录下的每日快照分片，你可以随时同步到本地数据库，让本地也拥有云端积累的全部历史差值和走势图：

```bash
git pull
pnpm run snapshots:import
```

### 3. 方案 1 静态托管下的功能对照表

| 功能 | 本地模式（方案 2） | 云端静态模式（方案 1） |
|---|---|---|
| 高 Star 榜 / 日周月增长榜 / 总榜与 10 领域榜 | ✅ | ✅（读静态 JSON） |
| 语言筛选、Top N、包含资源合集、深浅主题 | ✅ | ✅ |
| 历史日期榜单回看 | ✅ | ✅（读 `history/日期/*.json`） |
| Star 迷你走势图 | ✅ | ✅（随快照 JSON 一并导出） |
| README 内嵌抽屉 | ✅（raw 优先 + 缓存） | ✅（浏览器直连 raw） |
| 收藏夹 | ✅（存本地 SQLite，跨浏览器共享） | ✅（存当前浏览器 localStorage） |
| AI 中文简介 | ✅（本地后台生成） | ✅（Actions 里用 Secrets 生成） |
| 网页「立即更新」按钮 | ✅（直接后台触发） | 提示前往仓库 Actions 页点 Run workflow（如需改成按钮直接触发云端工作流，可用 `workflow_dispatch` API + GitHub Fine-grained Token 扩展） |

### 4. 备选：部署到 Vercel / Cloudflare Pages
`daily-collect.yml` 的前半段（采集、导出 `public/data` 并 commit push）与托管平台无关。只要保留前面 7 个 step（或在 Vercel/Cloudflare 里关闭 Pages 部署 step），Vercel 连上该仓库、设置 **Build Command = `pnpm run build`**、**Output Directory = `dist/web`**，云端每次 commit 新榜单 JSON 就会触发 Vercel 自动重新部署。

---

## 六、目录结构速览

```
├─ config/domains.json          # 10 个领域规则、资源过滤规则、抓取档位配置
├─ .github/workflows/daily-collect.yml  # 方案 1 云端工作流模板（已写好可直接用）
├─ scripts/
│  ├─ collect.ts                # 独立 CLI 采集脚本
│  ├─ snapshots.ts              # 快照分片导入/导出 CLI
│  └─ check-local.mjs           # 本地接口健康自检小工具
├─ src/
│  ├─ shared/types.ts           # 前后端共享 TypeScript 类型
│  ├─ core/                     # 纯业务核心（零 Web 框架依赖）
│  │  ├─ githubClient.ts        # 限速队列、Token/无Token切换、退避重试、额度保护
│  │  ├─ collector.ts           # 三层抓取池、分阶段落库、收藏补刷、手动冷却
│  │  ├─ classifier.ts          # 领域匹配、词边界关键词、资源过滤与黑白名单
│  │  ├─ rankings.ts            # 总榜/分榜/日周月/基准匹配/新星过渡/历史回看
│  │  ├─ aiSummary.ts           # OpenAI 兼容一句话简介、hash 缓存
│  │  ├─ settings.ts            # 本地设置存储、密钥脱敏、环境变量优先级
│  │  ├─ snapshotShards.ts      # 不可变每日快照分片导入导出（方案 1 数据同步核心）
│  │  ├─ staticExporter.ts      # 榜单查询执行器 + 静态 JSON 导出
│  │  └─ markdownUtils.ts       # README 相对图片/链接安全改写
│  ├─ db/database.ts            # node:sqlite DatabaseSync 数据访问层（WAL 模式）
│  ├─ server/index.ts           # Fastify API、每日定时器、开机补抓、单端口静态托管
│  └─ web/                      # React + Vite + Tailwind 前端
├─ tests/                       # Vitest 单元与内存库接口测试
└─ data/                        # 本地 SQLite 数据库与 settings.json（gitignore）
```
