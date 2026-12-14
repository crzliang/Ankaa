<h1 align="center">Ankaa</h1>

<p align="center">
  部署在 <strong>Tencent EdgeOne Makers</strong> 上的极简全栈个人博客系统。<br />
  Go 云函数后端 · EdgeOne PostgreSQL · Cloudflare R2 边缘缓存 · Aster 极简阅读美学
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Go-1.24-00ADD8?style=flat-square&logo=go&logoColor=white" alt="Go 1.24" />
  <img src="https://img.shields.io/badge/React-19-149ECA?style=flat-square&logo=react&logoColor=white" alt="React 19" />
  <img src="https://img.shields.io/badge/EdgeOne-Makers-0052D9?style=flat-square" alt="EdgeOne Makers" />
  <img src="https://img.shields.io/badge/PostgreSQL-PostgREST-4169E1?style=flat-square&logo=postgresql&logoColor=white" alt="PostgreSQL" />
  <img src="https://img.shields.io/badge/Storage-Cloudflare%20R2-F38020?style=flat-square&logo=cloudflare&logoColor=white" alt="Cloudflare R2" />
  <img src="https://img.shields.io/badge/Auth-Cap.js%20%2B%20TOTP%20%2B%20Passkey-141414?style=flat-square" alt="Auth" />
</p>

<p align="center">
  <a href="https://blog.crzliang.cn">在线演示</a> ·
  <a href="#核心特性">核心特性</a> ·
  <a href="#系统架构">系统架构</a> ·
  <a href="#部署到-edgeone-makers">快速部署</a> ·
  <a href="#本地开发">本地开发</a>
</p>

---

## 为什么是 Ankaa

静态博客写作优雅，但每次改一个字都要重新构建、评论与计数需要外挂服务；传统动态博客又往往臃肿沉重，需要自备服务器与运维。

**Ankaa** 将 [Aster](https://blog.crzliang.cn) 极简克制的单列阅读排版，与 **EdgeOne Makers Serverless 全栈基础设施**结合：

- **写作即生效** — 所有文章、观影、游戏、足迹、友链与站点配置均存于 EdgeOne Makers PostgreSQL，在线撰写发布，无需重新构建。
- **极致轻量的 Go 后端** — 后端基于 Go 标准库与零传递依赖的 `chi` 路由构建，原生内置 PostgREST 客户端、S3v4 签名、Cap PoW 验证、RFC 6238 TOTP 与 WebAuthn 验签，冷启动极快。
- **国内友好的 R2 图床加速** — 浏览器端自动将 PNG/JPG 压缩转为 WebP 写入 Cloudflare R2，前端通过 `/api/media/*` 经 Go 签名回源 + EdgeOne 边缘 1 年 `immutable` 强缓存分发，R2 可设为私有桶。
- **无第三方依赖的安全登录** — 后台内置自托管 **Cap.js** 工作量证明人机验证（复杂度可在线调节）、**TOTP 两步验证**与 **Passkey 通行密钥**免密登录。

---

## 核心特性

### 极简阅读与内容板块
| 板块 | 能力说明 |
| :--- | :--- |
| **文章阅读** | 58rem 极简单列版心、浅色/深色主题、自动目录（TOC）、代码高亮与一键复制、图片灯箱、打印优化、置顶、AI 内容标注、服务端密码加密解锁 |
| **检索与订阅** | 全站快捷键搜索（`⌘K`）、按年份归档时间线、分类与标签聚合、动态生成 `/rss.xml` |
| **生活合集** | **观影**（豆瓣评分与类型筛选）、**游戏**（Steam 封面网格与时长统计）、**出行**（中国与省内 SVG 航线地图 + 年度行程）、**友链**（分组展示）、**关于**（支持 `fastfetch` / `neofetch` ANSI 彩色终端设备卡片） |
| **原生计数** | 基于 PostgreSQL 原子 RPC 记录全站与单篇 PV / UV，支持从 [Kestrel](https://github.com/crzliang/Kestrel) 一键同步历史数据 |

### Ankaa Studio 后台工作台（`/admin`）
- **概览仪表盘**：文章总数、全站 PV / UV、分类热度统计与文章访问量排行 Top 10。
- **分屏写作台**：支持编辑 / 分屏 / 预览三种模式，内置 Markdown 工具栏（提示块 `:::tip`、代码块等）、字数与阅读时长估算、Permalink 留空自动随机生成、截图粘贴/拖拽自动压缩转 WebP 上传 R2。
- **全板块管理**：文章、媒体库（目录筛选 + 搜索 + 分页）、观影、游戏、出行路线、友链与分组、关于页、设备管理、联系方式、站点配置均可在线增删改。
- **多层安全认证**：数据库可覆盖 `.env` 管理员账号密码；内置 Cap.js 人机验证、TOTP 二维码绑定与 WebAuthn 通行密钥管理。

---

## 系统架构

```mermaid
flowchart LR
  Browser["浏览器 / 读者 & 管理员"] --> EdgeOne["EdgeOne 全球边缘节点 / CDN"]
  EdgeOne -->|"静态页面与资源"| Assets["Vite + React SPA (dist/)"]
  EdgeOne -->|"/api/* & /rss.xml"| GoFn["Go Cloud Function (chi Framework)"]
  GoFn -->|"PostgREST HTTPS API (sk_)"| PG[("EdgeOne Makers PostgreSQL")]
  GoFn -->|"S3v4 签名上传 / 私有回源"| R2[("Cloudflare R2")]
  GoFn -.->|"Cache-Control: immutable"| EdgeOne
```

---

## 部署到 EdgeOne Makers

### 1. 初始化数据库
在 **EdgeOne Makers PostgreSQL** 控制台的 SQL 编辑器中，依次执行：
1. [`db/migrations/001_init.sql`](db/migrations/001_init.sql)（全量表结构、索引、PV/UV 原子 RPC 与 RLS 策略）
2. （如已有旧表仅升级）[`db/migrations/002_settings_devices.sql`](db/migrations/002_settings_devices.sql)

### 2. 关联仓库并配置构建
在 EdgeOne Makers 控制台新建项目并关联本仓库：
- **构建命令**：`npm run build`
- **输出目录**：`dist`
- 平台会自动识别 [`edgeone.json`](edgeone.json) 与 [`cloud-functions/api.go`](cloud-functions/api.go)（Framework 模式自动挂载至 `/api/*`）。

### 3. 配置环境变量

| 变量名 | 必填 | 说明 |
| :--- | :---: | :--- |
| `EDGEONE_PG_URL` | 是 | EdgeOne Makers PG Data API 地址，如 `https://<host>/rest/v1` |
| `EDGEONE_PG_SECRET_KEY` | 是 | 服务端 Secret Key（`sk_...`，映射 `service_role`） |
| `ADMIN_USERNAME` | 是 | 默认管理员用户名（后台修改前生效） |
| `ADMIN_PASSWORD` | 是 | 默认管理员密码（后台清空自定义密码时自动回落） |
| `JWT_SECRET` | 是 | 32 位以上随机密钥，用于签发会话、Cap、TOTP 与 WebAuthn 令牌 |
| `SITE_URL` | 推荐 | 站点完整域名，用于 RSS 输出，如 `https://blog.crzliang.cn` |
| `R2_ACCOUNT_ID` | 可选 | Cloudflare Account ID（或直接填 `R2_ENDPOINT`） |
| `R2_BUCKET` | 可选 | Cloudflare R2 存储桶名称 |
| `R2_ACCESS_KEY_ID` | 可选 | R2 S3 API Access Key ID |
| `R2_SECRET_ACCESS_KEY` | 可选 | R2 S3 API Secret Access Key |
| `R2_PUBLIC_URL` | 可选 | 留空或填 `/api/media` 走 EdgeOne CDN 代理加速（推荐）；也可填 R2 自定义域名 |

### 4. 上线校验
1. 访问 `https://<你的域名>/api/health`，确认返回 `pg_configured: true` 与 `r2_configured: true`。
2. 访问 `https://<你的域名>/admin`，完成人机验证登录，在 **站点配置** 中完成站点信息、TOTP 两步验证与通行密钥绑定。

---

## 本地开发

```bash
# 1. 安装前端依赖并准备环境变量
npm install
cp .env.example .env

# 2. 启动 Go 后端（本地默认监听 :9090，避免占用常用 9000 端口）
npm run dev:api

# 3. 新开终端启动 Vite 前端（:5173，自动代理 /api、/media、/rss.xml）
npm run dev
```

### 运行测试与 EdgeOne 本地构建校验

```bash
go test -v ./...                 # Go 单元测试（Server / Cap / R2 / TOTP / WebAuthn）
npm run build                    # TypeScript 类型检查 + Vite 生产构建
npx edgeone@latest makers build  # 完整模拟 EdgeOne Makers 云端构建
```

---

## 数据迁移工具

项目内置了从静态博客 **Aster** 与 **Kestrel** 平滑迁移的工具：

- **全量数据迁移**：`npm run import:aster -- --api`（导入文章、观影、游戏、友链、出行路线、关于页与设备卡片）
- **静态图床与文章配图迁移至 R2**：`go run ./scripts/migrate_r2` 与 `go run ./scripts/migrate_post_images`
- **Kestrel 历史计数同步**：在已部署的白名单域名下访问 `/admin/settings`，点击「立即从 Kestrel 同步」即可一键导入全站与单篇 PV / UV。

---

## 项目结构

```text
Ankaa/
├── edgeone.json                     # EdgeOne Makers 构建、缓存头与 SPA 路由配置
├── go.mod                           # Go 模块定义（标准库 + chi/v5）
├── cloud-functions/
│   └── api.go                       # EdgeOne Go Cloud Functions 入口（自动挂载 /api/*）
├── internal/
│   ├── auth/                        # HS256 JWT & 密码哈希
│   ├── cap/                         # 原生 Cap.js SHA-256 PoW 挑战与验签
│   ├── config/                      # 环境变量解析
│   ├── model/                       # 数据模型
│   ├── pgclient/                    # EdgeOne Makers PG (PostgREST) HTTP 客户端
│   ├── r2/                          # 纯 Go AWS SigV4 / Cloudflare R2 客户端
│   ├── server/                      # REST API、RSS、搜索、统计、媒体代理与后台接口
│   ├── totp/                        # RFC 6238 TOTP 两步验证
│   └── webauthn/                    # 纯 Go WebAuthn (ES256 / RS256) 通行密钥验签
├── db/migrations/                   # PostgreSQL 幂等建表脚本
├── scripts/                         # Aster 数据与 R2 图片迁移工具
└── src/                             # React + TypeScript + Vite 前端与 Ankaa Studio 后台
```

---

## License

内容默认采用 [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/) 许可协议。
