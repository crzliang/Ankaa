# Ankaa

基于 **Tencent EdgeOne Makers** 部署的全栈个人博客系统：

- **后端**：Golang（EdgeOne Cloud Functions，纯标准库零外部依赖，框架模式监听 `:9000`）
- **数据库**：EdgeOne Makers PostgreSQL（通过 PostgREST HTTPS Data API 访问，内置 `db/migrations/001_init.sql` 与原子 PV/UV 统计 RPC）
- **前端**：完整复用 [Aster](/Users/liang/Workspace/Aster) 的极简单列视觉设计与全部板块（文章、时间线、分类、标签、观影、游戏墙、出行足迹地图、友链、关于与设备终端卡片、RSS），并新增：
  - 后台管理面板（`/admin`）：管理员登录、Markdown 文章撰写与实时预览、置顶/加密/AI 标注/草稿、友链/观影/游戏/出行/关于页管理
  - 站内全文搜索（`⌘K` / 顶部搜索按钮）
  - 站点与单篇文章 PV/UV 阅读量统计

## 目录结构

```text
Ankaa/
├── edgeone.json                     # EdgeOne Makers 构建、Go 云函数与路由配置
├── .env.example                     # 环境变量模板
├── db/migrations/
│   ├── 001_init.sql                 # 表结构、索引、PV/UV RPC 与 RLS 策略
│   └── 002_seed_aster.sql           # （运行 import:aster --sql 生成）Aster 全量数据
├── cloud-functions/                 # EdgeOne Go Cloud Functions 后端
│   ├── go.mod
│   ├── main.go
│   └── internal/
│       ├── auth/                    # HS256 JWT & 文章密码哈希
│       ├── config/                  # 环境变量加载
│       ├── model/                   # 数据模型
│       ├── pgclient/                # EdgeOne Makers PG Data API (PostgREST) 客户端
│       └── server/                  # REST API 路由、RSS、搜索、统计与后台接口
├── scripts/
│   └── import-aster.mjs             # 一键导入 Aster 现有文章/观影/游戏/友链/出行/关于数据
├── public/                          # 从 Aster 迁移的头像、海报、游戏封面等本地静态资源
└── src/                             # React + Vite + TypeScript 动态前端（Aster 样式）
```

## 快速开始（本地开发）

1. **安装前端依赖并配置环境变量**：

```bash
npm install
cp .env.example .env
# 编辑 .env，填入 EdgeOne Makers PostgreSQL 的 EDGEONE_PG_URL 与 EDGEONE_PG_SECRET_KEY
```

2. **初始化数据库与导入 Aster 数据**：

- 在 EdgeOne Makers PostgreSQL 控制台执行 `db/migrations/001_init.sql`（或在部署时由平台自动迁移）。
- 导入现有 Aster 博客数据（二选一）：

```bash
# 方式 A：生成幂等 SQL 文件 db/migrations/002_seed_aster.sql，在 PG 控制台执行
npm run import:aster -- --sql

# 方式 B：直接通过 EdgeOne Makers PG Data API 写入数据库
npm run import:aster -- --api
```

3. **启动前后端本地联调**：

```bash
# 终端 1：启动 Go 后端（默认监听 :9000）
npm run dev:api

# 终端 2：启动 Vite 前端（默认监听 :5173，自动代理 /api 与 /rss.xml 到 :9000）
npm run dev
```

## 部署到 EdgeOne Makers

1. 将本仓库推送到 GitHub / GitLab 等代码托管平台。
2. 在 **EdgeOne Makers** 控制台新建项目并关联本仓库：
   - **构建命令**：`npm run build`
   - **输出目录**：`dist`
   - 平台会自动识别 `cloud-functions/` 中的 `go.mod` 与 `main.go` 进行 Go 云函数构建。
3. 在项目控制台绑定 **EdgeOne Makers PostgreSQL** 数据库，并执行 `db/migrations/001_init.sql`（以及 `002_seed_aster.sql`）。
4. 在项目环境变量中配置：
   - `EDGEONE_PG_URL`：PostgreSQL Data API 地址（如 `https://<host>/rest/v1`）
   - `EDGEONE_PG_SECRET_KEY`：服务端 Secret Key（`sk_...`）
   - `ADMIN_USERNAME` / `ADMIN_PASSWORD`：后台管理账号与强密码
   - `JWT_SECRET`：随机密钥
   - `SITE_URL`：你的博客域名（如 `https://blog.crzliang.cn`）
5. 部署完成后访问 `/admin` 即可在线发布文章和管理全站数据。
