# Z Webhook

Z Webhook 是基于 NestJS 和 SQLite 的统一消息通知服务。当前版本支持飞书和钉钉群机器人渠道管理、API Key 管理及统一通知投递。

## 本地运行

使用 Node.js 22 和 pnpm 12.26.0。

```sh
pnpm install --frozen-lockfile
pnpm start:dev
```

首次访问 [首页](http://localhost:9000/) 时创建管理员，再用该账号登录。密码需为 8–128 位，包含字母和数字。服务通过 HttpOnly Cookie 保持 30 天会话，并将令牌摘要和到期时间保存至 SQLite。沿用数据库重启后，未到期会话仍可使用。首次升级时，旧版本进程内的会话需要重新登录。

会话剩余不超过 7 天时，受保护接口会签发有效期为 30 天的新令牌并立即作废旧令牌。并发携带刚被替换的旧令牌会收到 `1410`，前端等待新 Cookie 后会短暂重试。退出撤销当前会话，修改密码撤销全部会话。来自同一来源地址的登录失败达到 5 次后锁定 10 分钟，登录成功清除失败次数。

| 环境变量 | 默认值 | 用途 |
| --- | --- | --- |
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

管理页面只需填写项目名称并配置投递渠道，服务会生成内部标识。管理员可在项目列表的「查看 Key」中随时复制当前 API Key。重置后，原 Key 立即失效，接入方需改用新 Key。修改项目名称、渠道顺序、投递模式或启用状态时，现有 Key 继续有效。

| 接口 | 功能 |
| --- | --- |
| `GET/POST /api/apps`、`PUT/DELETE /api/apps/:id` | 管理项目。写入时提交名称、启用状态、投递模式及有序的 `channelIds`。兼容已有调用方传入 `code`。省略时，创建会生成标识，编辑会保留已有标识。 |
| `POST /api/apps/:id/reset-key` | 生成新 Key，保留原渠道绑定和投递模式。 |
| `POST /api/apps/:id/reveal-key` | 管理员查看指定项目的完整 Key。 |
| `GET /api/v1/channels` | 持 Key 查看绑定渠道、优先级、启用状态及模式。 |
| `POST /api/v1/notify` | 持 Key 发送通知。只接受 `content`、`title` 和 `format`，传入渠道、投递模式或查询参数会返回业务码 `1400`。 |

```http
POST /api/v1/notify
Authorization: Bearer <API_KEY>
Content-Type: application/json

{"title":"下载完成","content":"媒体文件已入库","format":"text"}
```

返回中的 `attempted` 与 `succeeded` 分别为实际尝试和成功次数，`results` 按配置优先级给出逐渠道结果。通知接口默认每项目每分钟最多 60 次，实际尝试的投递以同一 `requestId` 写入 SQLite。

## 发送记录与系统设置

发送记录支持按项目、渠道、结果和时间查询，并展示完整消息正文、失败原因和耗时。管理员可用原渠道的当前配置重发失败消息。重发写入一条新记录，保留原记录；原渠道已停用或删除时不能重发。概览按服务部署时区的自然日统计投递次数和成功率，渠道测试及手动重发也计入统计。

| 管理接口 | 功能 |
| --- | --- |
| `GET /api/logs` | 支持 `projectId`、`channelId`、`result`（`success` / `failure`）、`from`、`to`、`page` 和 `pageSize`。时间使用 UTC ISO 格式，起始包含、结束排除。 |
| `GET /api/logs/:id`、`POST /api/logs/:id/resend` | 读取详情和重发失败记录。重发可提交原始 `requestId` 校验记录身份。 |
| `GET /api/overview` | 今日统计和最近十条失败记录。 |
| `GET/PUT /api/settings` | 读取或更新记录保留天数 `retentionDays`、每项目每分钟限流 `requestsPerMinute` 和全局消息前缀 `messagePrefix`。 |
| `PUT /api/auth/password` | 提交 `currentPassword` 和 `newPassword` 修改密码；成功后所有旧管理员会话失效。 |

保留天数默认 30 天，可设置为 7–180 天。服务启动时和此后每小时清理一次。调整限流后，下一次通知立即采用新阈值，保留当分钟已用额度。

消息前缀默认是 `【Z Webhook】`，在「系统设置 → 通知与记录」修改，留空关闭。正式通知、渠道测试和重发使用当前前缀。飞书和钉钉机器人启用关键词校验时，可配置 `Z Webhook`，也可以使用自定义前缀包含的关键词。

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

## Docker 部署

生产镜像为 `docker.io/jiuwusan/z-webhook`，Compose 默认拉取 `latest`。需要固定镜像时，可在 `.env` 中将 `IMAGE_TAG` 设置为已发布的提交 SHA。开发和生产均固定监听 `0.0.0.0:9000`，Compose 固定映射 `9000:9000`。

```sh
docker network inspect wk >/dev/null 2>&1 || docker network create wk
docker compose pull
docker compose up -d --wait
```

同一 `wk` 网络中的业务容器通过 `http://z-webhook:9000/api/v1/notify` 调用。生产管理后台通过 HTTPS 访问，以便浏览器发送 Secure 会话 Cookie。

管理页面与静态资源均使用相对路径，同一镜像无需重新构建即可通过 Nginx 反向代理到任意非根路径（如 `/webhook/`），同时保留容器内根路径供同网容器直连。Nginx 需对无尾斜杠入口做跳转、通过 `proxy_pass` 末尾 `/` 剥离前缀，并使用 `proxy_cookie_path` 重写会话 Cookie 路径：

```nginx
location = /webhook {
    return 301 /webhook/;
}

location ^~ /webhook/ {
    proxy_pass http://127.0.0.1:9000/;
    proxy_cookie_path /api /webhook/api;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```

使用 HTTPS 访问时，可以从 Android Chrome 的菜单安装应用，或在 iOS Safari 的分享菜单中选择「添加到主屏幕」。内网 IP 通过 HTTP 访问时，Android Chrome 可能只提供网页快捷方式。

SQLite 位于容器内的 `/app/data/z-webhook.sqlite`，由 Compose 命名数据卷持久化。替换镜像或重建容器时沿用同一 Compose 项目名和数据卷。常规停机使用 `docker compose down`，避免附加会删除数据卷的 `--volumes`。

API Key 的加密密钥文件位于 SQLite 文件同一目录，文件名为数据库文件名加 `.key`，由服务首次签发 Key 时创建。备份和恢复时应保留同一数据目录内配套的数据库及密钥文件。

升级前记录当前镜像对应的提交 SHA，停止服务并完整备份数据目录。例如执行 `docker compose stop z-webhook`，再执行 `docker compose cp z-webhook:/app/data ./z-webhook-backup`。拉取新的 `latest` 镜像并启动。需回退时将 `IMAGE_TAG` 设为升级前的提交 SHA。若旧镜像与新库结构不兼容，先停止服务，再恢复升级前的完整数据目录并确保容器内的 `node` 用户可读写。

## 镜像构建与验收

```sh
docker build --platform linux/amd64 -t jiuwusan/z-webhook:local .
IMAGE_TAG=local docker compose up -d --pull never --wait
```

GitHub Actions 在 PR、`master` 推送及手动触发时构建 Linux amd64 镜像。镜像构建包含静态检查、TypeScript 编译和自动化测试。容器验收检查端口 `9000`、非 root 运行、SQLite 写入、重建后的数据保留和同网络的健康检查。

推送到 `master` 后，GitHub Actions 在容器验收通过时自动使用仓库 Secret `DOCKERHUB_TOKEN` 发布镜像，`latest` 和完整提交 SHA 指向同一个镜像。PR 只执行构建验收。需要手动补发时，可在 `master` 上运行工作流并勾选 `publish`。
