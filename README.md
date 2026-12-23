# ais-apis2one

一个用于 Google AI Studio（Gemini）的多密钥代理。它在本机提供 OpenAI 兼容接口和 Gemini 原生接口，支持流式响应、故障切换和用量统计。管理面板和 SQLite 数据库随服务一起运行。

[Windows x64 便携版](https://github.com/chenxi823/ais-apis2one/releases/latest/download/ais-apis2one-windows-x64.zip) · [通用运行版 ZIP](https://github.com/chenxi823/ais-apis2one/archive/refs/heads/main.zip) · [TypeScript 源码](https://github.com/chenxi823/ais-apis2one/tree/build-one) · [Linux 和 Docker 部署指南](docs/deploy-linux.md)

## 本机启动

两种运行版都包含应用依赖，无需执行 `npm install` 或编译。

- **Windows x64 便携版**内含 Node.js。完整解压 ZIP，双击 `start.cmd`。
- **通用运行版**来自 `main` 分支，需要 [Node.js](https://nodejs.org/) 22.13 或更高版本，建议使用 24 LTS。解压后在该目录执行 `node start.mjs`，Windows 也可双击 `start.cmd`。

首次启动后，打开解压目录中生成的 `.env` 文件。用 `ADMIN_KEY` 的值登录 [管理面板](http://127.0.0.1:3060/ui)，点击「添加 Key」或「批量导入」，填入自己的 Google AI Studio API Key。

在客户端填写下表中的地址，API Key 一栏填写 `.env` 中的 `AUTH_KEY`。

| 接口 | 本机 Base URL |
| --- | --- |
| OpenAI 兼容 | `http://127.0.0.1:3060/v1` |
| Gemini 原生 | `http://127.0.0.1:3060` |

用 [健康检查](http://127.0.0.1:3060/health) 确认服务是否启动。按 `Ctrl+C` 停止服务。修改 `.env` 后需要重启。

> 首次启动时，如果没有 `.env` 且环境中未设置 `AUTH_KEY`，启动器会随机生成两个独立的密钥。已有配置不会被覆盖。请妥善保管 `.env` 和 `data/`，它们包含明文密钥，不能随项目分享。远程使用请配置 HTTPS，并保持应用仅供可信的反向代理访问。

## 功能

- **协议支持**。OpenAI 聊天、模型列表、向量接口，以及 Gemini 原生生成、流式输出、计数和嵌入接口。聊天请求会移除顶层的 `frequency_penalty`。
- **密钥轮换**。优先选择最久未使用的可用密钥。遇到限流或模型过载时，按密钥和模型分别冷却。确认密钥失效后停用该密钥。普通权限错误直接返回给客户端。
- **故障切换**。对话与生成请求默认同时使用 3 个密钥，等待 4 秒仍无有效数据就逐步增加到 5 个。收到首个有效数据块后取消其余请求。并发请求可能额外消耗上游配额。
- **管理面板**。管理上游和客户端密钥、测活、查看最近 50 条调度记录，以及按时间和模型汇总的 Token 用量。流式聊天会请求上游返回用量信息。
- **上游配置**。默认连接 `https://generativelanguage.googleapis.com`。可配置 `GEMINI_API_BASE` 或 `UPSTREAM_PROXY`。代理和测活均拒绝上游重定向，请使用最终 API 地址。

## 调度与重试

| 请求 | 转发方式 |
| --- | --- |
| OpenAI 聊天、Gemini `generateContent` 和 `streamGenerateContent` | 支持多 Key 竞速。HTTP 200 必须收到非空数据块才能胜出，空响应按上游失败处理 |
| GET、HEAD、OpenAI 向量、Gemini `countTokens`、`embedContent` 和 `batchEmbedContents` | 每次只发给一个 Key，遇到可重试错误时依次切换 |
| 创建批处理任务、文件和缓存写入，以及其他未列出的写操作 | 只发送一次，避免响应丢失后重复创建资源 |

若希望减少并发带来的额外上游调用，将 `RACE_INITIAL_CONCURRENCY` 和 `RACE_MAX_CONCURRENCY` 都设为 `1`。代理请求体上限为 50 MiB。上传时间计入首字总预算，上传超时返回 `408`，等待上游首字超时返回 `504`。

## 客户端接入

远程访问时，把本机地址换成部署的 HTTPS 域名，例如 OpenAI 兼容接口使用 `https://proxy.example.com/v1`，Gemini 原生接口使用 `https://proxy.example.com`。客户端可以使用 `Authorization: Bearer`，Gemini 原生接口也支持 `x-goog-api-key` 或 `x-api-key` 请求头。请避免在 URL 参数中传递密钥，以免出现在访问日志里。

## 从源码开发

`build-one` 包含 TypeScript 源码、测试和打包配置。`main` 仅包含运行和部署所需的文件。

```sh
git clone --branch build-one https://github.com/chenxi823/ais-apis2one.git
cd ais-apis2one
npm ci
npm run typecheck
npm test
npm start
```

`npm test` 会先编译到 `dist/`，再用本机模拟的上游服务测试，无需真实密钥。首次启动后，可用 `npm run dev` 监听源码变化。

执行 `npm run release` 生成与 `main` 结构一致的独立运行版。打包前请把已有的 `release/` 移到别处，脚本会拒绝覆盖已有目录。

制作 Windows x64 便携版时，将官方 Node.js Windows x64 ZIP 中的 `node.exe` 和 `LICENSE` 放进运行版的 `runtime/` 子目录后一起压缩。请只打包未启动过的干净副本。

## 环境变量说明

| 名称 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `AUTH_KEY` | 是 | 无 | 默认客户端调用密钥，修改后重启会停用上一次配置的值 |
| `ADMIN_KEY` | 否 | 同 `AUTH_KEY` | Web 管理界面与 `/api/*` 管理接口的独立登录密码 |
| `SESSION_TTL_MS` | 否 | `604800000` | 管理面板登录有效期，默认 7 天 |
| `HOST` | 否 | `127.0.0.1` | 监听地址（Docker 内默认 `0.0.0.0`） |
| `TRUST_PROXY` | 否 | `0` | 应用只接受可信反代的连接时可设为 `1`，登录限流使用 `X-Forwarded-For` 的最后一项。默认使用 TCP 对端地址 |
| `PORT` | 否 | `3060` | 监听端口 |
| `DB_PATH` | 否 | `./data/ais-proxy.db` | SQLite 数据库文件路径 |
| `GEMINI_API_BASE` | 否 | `https://generativelanguage.googleapis.com` | 上游 Google AI Studio API 地址 |
| `UPSTREAM_PROXY` | 否 | 无 | 可选 HTTP/HTTPS 出站代理（海外直连留空即可） |
| `KEY_MIN_INTERVAL_MS` | 否 | `200` | 单 Key 最小调度间隔（毫秒） |
| `DEFAULT_COOLDOWN_MS` | 否 | `60000` | 429 限流默认冷却时间（毫秒） |
| `DAILY_QUOTA_COOLDOWN_MS` | 否 | `1800000` | 每日配额耗尽冷却时间（毫秒，默认 30 分钟） |
| `TRANSIENT_COOLDOWN_MS` | 否 | `15000` | 5xx / 网络瞬时错误退避时间（毫秒） |
| `OVERLOAD_COOLDOWN_MS` | 否 | `5000` | `503` 模型过载短退避时间（毫秒，按 Key+模型 维度） |
| `MAX_RETRY_KEYS` | 否 | `25` | 单次请求最多自动切换尝试的 Key 数量 |
| `RACE_INITIAL_CONCURRENCY` | 否 | `3` | 无状态对话/生成请求起手并发竞速的 Key 数量（设为 `1` 关闭起手并发） |
| `RACE_MAX_CONCURRENCY` | 否 | `5` | 慢首字阶梯加压后的最高并发 Key 数量 |
| `HEDGE_DELAY_MS` | 否 | `4000` | 未出首字时每隔多少毫秒追加 1 个并发 Key（设为 `0` 关闭阶梯加压） |
| `FIRST_BYTE_TIMEOUT_MS` | 否 | `120000` | 单个在途 Key 等待首字（响应头 + 首块数据）超时（毫秒） |
| `REQUEST_TIMEOUT_MS` | 否 | `600000` | 整次请求在拿到首字前的总等待预算（毫秒） |
| `STREAM_IDLE_TIMEOUT_MS` | 否 | `60000` | 胜出开始吐字后的流式分片空闲超时（毫秒，每次收到新分片自动重置） |
| `DEFAULT_GEMINI_KEYS` | 否 | 无 | 仅当数据库从未保存过上游 Key 时自动导入（逗号分隔） |

整数配置请填写十进制数字，不带小数或单位。远程部署建议单独设置 `ADMIN_KEY`。若留空，持有 `AUTH_KEY` 的客户端也能登录管理面板。登录请求体上限为 64 KiB。

从旧版本升级时，数据库只记录最近一次配置的 `AUTH_KEY`。如果旧版本已轮换多次，请在「我的密钥」页检查并停用更早遗留的调用密钥。

## 接口一览

| 方法 | 路径 | 说明 | 鉴权 |
| --- | --- | --- | --- |
| `GET` | `/health` | 轻量健康检查 | 否 |
| `GET` | `/` | 浏览器跳转 `/ui`；非 HTML 返回服务与密钥池 JSON 状态 | 否 |
| `GET` | `/ui` | 管理面板入口，未登录时显示登录页 | 否 |
| `GET` | `/api/overview` | 密钥池概况、调用密钥数、最近活动 | 登录 Cookie 或 `ADMIN_KEY` |
| `GET/POST/PATCH/DELETE` | `/api/keys*` | 密钥池增删改查、批量导入、测活、恢复 | 登录 Cookie 或 `ADMIN_KEY` |
| `GET/POST/PATCH/DELETE` | `/api/client-keys*` | 管理客户端调用密钥，列表包含完整密钥 | 登录 Cookie 或 `ADMIN_KEY` |
| `GET` | `/api/usage` | 按时间范围汇总调用和 Token 用量 | 登录 Cookie 或 `ADMIN_KEY` |
| `GET/DELETE` | `/api/activity` | 查询/清空最近 50 条轮询与切换记录 | 登录 Cookie 或 `ADMIN_KEY` |
| `POST` | `/v1/chat/completions` | OpenAI 兼容聊天补全（支持流式 SSE） | `AUTH_KEY` |
| `GET` | `/v1/models` | 模型列表（自动区分 OpenAI / Gemini 协议） | `AUTH_KEY` |
| `POST` | `/v1/embeddings` | OpenAI 兼容向量接口 | `AUTH_KEY` |
| `ALL` | `/v1beta/*`、`/v1/models/*` | Gemini 原生接口透明代理（支持流式 SSE） | `AUTH_KEY` |

清理失效 Key 只删除面板中标为「失效」的条目，已禁用的条目保留。通过掩码删除时，若匹配多条会返回 `409`，请改用 `DELETE /api/keys/:id`。测活可以触发冷却或标记失效，不计入代理调用次数。
