# Z Webhook

Z Webhook 是基于 NestJS 和 SQLite 的统一消息通知服务。当前工程提供同源首页、健康检查和数据库初始化。

## 本地运行

使用 Node.js 22 和 pnpm 12.26.0。

```sh
pnpm install --frozen-lockfile
pnpm start:dev
```

访问 [首页](http://localhost:3000/) 或 [健康检查](http://localhost:3000/api/health)。

| 环境变量 | 默认值 | 用途 |
| --- | --- | --- |
| `PORT` | `3000` | HTTP 监听端口，范围 1–65535。服务监听 `0.0.0.0`。 |
| `DATABASE_PATH` | `data/z-webhook.sqlite` | SQLite 文件路径。相对路径以进程工作目录为基准，目录在启动时创建。 |

开发和构建后的启动命令均可从进程环境或工作目录的 `.env` 读取配置，进程环境优先。部署时挂载 SQLite 文件所在的目录以保留数据。

## 构建与验证

```sh
pnpm test
pnpm build
pnpm start
```

启动时执行待应用的 TypeORM 迁移，迁移完成后开始监听。健康检查成功时返回 HTTP 200 和业务码 `200`，SQLite 不可用时返回业务码 `1500`。容器探针应检查响应体中的业务码及 `data.status`。
