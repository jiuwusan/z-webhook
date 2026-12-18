# Z Webhook

Z Webhook 是基于 NestJS 和 SQLite 的统一消息通知服务。当前版本支持飞书和钉钉群机器人渠道管理、API Key 管理及统一通知投递。

## 本地运行

使用 Node.js 22 和 pnpm 12.26.0。

```sh
pnpm install --frozen-lockfile
pnpm start:dev
```

首次访问 [首页](http://localhost:3000/) 时创建管理员，再用该账号登录。密码需为 8–128 位，包含字母和数字。服务通过 HttpOnly Cookie 维持 8 小时会话；重启后需要重新登录。来自同一来源地址的登录失败达到 5 次后锁定 10 分钟，登录成功清除失败次数。

| 环境变量 | 默认值 | 用途 |
| --- | --- | --- |
| `PORT` | `3000` | HTTP 监听端口，范围 1–65535。服务监听 `0.0.0.0`。 |
| `DATABASE_PATH` | `data/z-webhook.sqlite` | SQLite 文件路径。相对路径以进程工作目录为基准，目录在启动时创建。 |
| `AUTH_COOKIE_SECURE` | 生产环境和 HTTPS 请求启用 | `true` 强制开启 Secure Cookie，`false` 用于受控的 HTTP 调试。 |

开发和构建后的启动命令均可从进程环境或工作目录的 `.env` 读取配置，进程环境优先。部署时挂载 SQLite 文件所在的目录以保留数据。

首次初始化应在受控网络完成。反向代理部署时，登录限流默认使用服务实际连接对端的 IP；通过同一代理进入的登录请求共享该计数。初始化、登录和退出的写请求均须携带 `X-Webhook-Request: 1`。

## 通知渠道

登录后台后打开「通知渠道」，新增群机器人配置并保存，再选择「发送测试消息」。测试内容支持填写群机器人要求的关键词。飞书支持 `open.feishu.cn` 的机器人 V2 Webhook，钉钉兼容存量 `oapi.dingtalk.com/robot/send` 群机器人 Webhook。

管理接口只返回脱敏地址和密钥设置状态。编辑时留空保留原地址和原密钥，可显式清空密钥。更换渠道类型须提供该厂商的新地址，并在已配置密钥时替换或清空原密钥。测试发送读取当前保存的配置，单次超时为 10 秒。

| 管理接口 | 功能 |
| --- | --- |
| `GET /api/channels`、`POST /api/channels` | 查看脱敏列表、创建渠道 |
| `PUT /api/channels/:id`、`DELETE /api/channels/:id` | 更新配置、删除渠道。存在项目引用时，确认删除使用 `?confirm=true`。 |
| `POST /api/channels/:id/test` | 向启用渠道发送测试消息，可传 JSON `content`。结果在 `data.ok`，失败时可读 `data.reason`。 |

这些接口使用管理员会话，写请求须同时携带 `X-Webhook-Request: 1`。

## 接入项目与通知 API

登录后台后，打开「接入项目」，创建项目并绑定至少一个渠道。「按优先级发送」从首个启用渠道开始，失败或超时后尝试下一个，成功后停止。「全部发送」并发向每个已绑定且启用的渠道投递一次。

项目标识使用 1–64 位小写字母、数字、连字符或下划线，首位为字母或数字。完整 API Key 只在创建或重置时展示，重置后旧 Key 立即失效。编辑顺序、切换投递模式和启停项目可继续使用现有 Key。

| 接口 | 功能 |
| --- | --- |
| `GET/POST /api/apps`、`PUT/DELETE /api/apps/:id` | 管理项目。写入时提交名称、标识、启用状态、投递模式及有序的 `channelIds`。 |
| `POST /api/apps/:id/reset-key` | 生成新 Key，保留原渠道绑定和投递模式。 |
| `GET /api/v1/channels` | 持 Key 查看绑定渠道、优先级、启用状态及模式。 |
| `POST /api/v1/notify` | 持 Key 发送通知。只接受 `content`、`title` 和 `format`，传入渠道、投递模式或查询参数会返回业务码 `1400`。 |

```http
POST /api/v1/notify
Authorization: Bearer <API_KEY>
Content-Type: application/json

{"title":"下载完成","content":"媒体文件已入库","format":"text"}
```

返回中的 `attempted` 与 `succeeded` 分别为实际尝试和成功次数，`results` 按配置优先级给出逐渠道结果。通知接口默认每项目每分钟最多 60 次，实际尝试的投递以同一 `requestId` 写入 SQLite。

## 后端目录

`src/` 沿用 z-media-workflow 后端的分层。项目根目录为独立 NestJS 应用，管理页面资源位于 `public/`。

| 目录 | 职责 |
| --- | --- |
| `src/controller/` | HTTP 路由、请求校验与响应 |
| `src/service/` | 管理员业务、会话、限流与健康检查 |
| `src/util/` | 请求、Cookie、业务错误和运行配置工具 |
| `src/model/` | 数据模型与版本化迁移 |
| `src/database/` | TypeORM 与 SQLite 连接配置 |
| `src/middleware/` | 全局 HTTP 异常过滤 |

## 构建与验证

```sh
pnpm test
pnpm build
pnpm start
```

启动时执行待应用的 TypeORM 迁移，迁移完成后开始监听。健康检查成功时返回 HTTP 200 和业务码 `200`，SQLite 不可用时返回业务码 `1500`。容器探针应检查响应体中的业务码及 `data.status`。
