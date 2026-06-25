# Claude Code 双模型 API 代理网关

根据模型名自动路由到不同的 API 服务商，支持模型名重写，带可视化管理面板。

## ✨ 功能特性

- 🔄 **自动路由**：根据 Claude Code 请求的模型名自动路由到不同服务商
- 🔀 **模型名重写**：请求/响应双向重写，Claude Code 无感知
- 📡 **流式支持**：完整支持 SSE 流式传输
- 🖥️ **管理面板**：可视化添加/编辑/删除路由，一键测试连通性
- 📊 **请求统计**：实时统计请求数、错误数、延迟
- 💾 **配置持久化**：路由配置保存到 `routes.json`，重启不丢失
- ⏱️ **超时控制**：可配置请求超时时间
- 🔒 **Key 安全**：API Key 脱敏显示，`.env` 文件不入库

## 🚀 快速开始

### 1. 安装依赖

```bash
cd claude-proxy
npm install
```

### 2. 配置 API Key

编辑 `.env` 文件：

```env
OPUS_API_KEY=你的火山引擎Key
SONNET_API_KEY=你的讯飞Key
PROXY_PORT=8080
REQUEST_TIMEOUT=120000
```

### 3. 启动代理

```bash
npm start
# 或双击 start.bat（Windows）
```

### 4. 打开管理面板

浏览器访问 http://localhost:8080

### 5. 启动 Claude Code

```bash
export ANTHROPIC_BASE_URL=http://localhost:8080
export ANTHROPIC_API_KEY=any
claude
```

## 📋 路由规则

| Claude Code 模型名 | 转发模型名 | 服务商 |
|---|---|---|
| `opus` / `fable` | `glm-latest` | 火山引擎 |
| `sonnet` / `haiku` | `xopglm51` | 讯飞 |

可在管理面板中自由添加/修改路由。

## 🤖 双 Agent 协作

项目内置了两个 Agent 定义文件，用于"规划→执行→审查"工作流：

### Planner（规划/审查）— 使用火山引擎
- 文件：`.claude/agents/planner.md`
- 模型：`opus`（路由到火山引擎 glm-latest）
- 职责：分析需求、拆分任务、审查代码

### Coder（执行）— 使用讯飞
- 文件：`.claude/agents/coder.md`
- 模型：`sonnet`（路由到讯飞 xopglm51）
- 职责：实现代码修改、响应审查反馈

### 使用方式

在 Claude Code 中创建 Team，planner 分配任务给 coder，coder 完成后 planner 审查：

```
用户需求 → Planner 分析拆分 → Coder 实现 → Planner 审查 → ✅ 通过 / ❌ 修改
```

## 🛠️ 管理面板 API

| 接口 | 方法 | 说明 |
|---|---|---|
| `/api/routes` | GET | 获取所有路由 |
| `/api/routes/:keyword` | PUT | 添加/更新路由 |
| `/api/routes/:keyword` | DELETE | 删除路由 |
| `/api/routes/:keyword/test` | POST | 测试路由连通性 |
| `/api/stats` | GET | 获取请求统计 |
| `/health` | GET | 健康检查 |

## 📁 项目结构

```
claude-proxy/
├── proxy.mjs              # 代理网关主程序（含管理面板）
├── .env                   # API Key 配置（不入库）
├── .gitignore
├── package.json
├── start.bat              # Windows 启动脚本
├── README.md
├── routes.json            # 路由配置持久化（运行时生成）
└── .claude/agents/
    ├── planner.md         # 规划/审查 Agent 定义
    └── coder.md           # 代码实现 Agent 定义
```

## ⚠️ 注意事项

- `.env` 文件包含 API Key，已被 `.gitignore` 排除，不会提交到 Git
- 火山引擎有配额限制，超限后需等待重置
- 代理必须先于 Claude Code 启动
- 修改路由配置后无需重启，立即生效
