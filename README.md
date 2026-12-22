# CQ3D

[客户端核心玩法](docs/client-gameplay.md) · [项目上下文](PROJECT_CONTEXT.md) · [远程部署](docs/deployment.md)

## 项目目录

| 目录 | 职责 |
| --- | --- |
| `client/` | Vue 3 客户端，包含独立 package.json、锁文件、配置、测试和依赖 |
| `admin/` | [Vue 3 管理端](admin/README.md) |
| `server/` | [业务 API、开奖服务与数据库工具](server/README.md) |
| `docs/` | 项目共享产品与设计文档 |
| `scripts/` | 三端共享发布工具 |
| `ftp/` | 本地发布产物，已被 Git 忽略 |

三端分别管理工程与依赖；根目录不设置 npm 工程或 workspace。客户端运行说明见 [client/README.md](client/README.md)，目录规范见 [AGENTS.md](AGENTS.md)。

## 生成发布产物

先在对应端目录安装依赖（客户端执行 `cd client && npm ci`），然后回到根目录运行对应脚本：

| 端 | Linux / macOS | Windows | 输出 |
| --- | --- | --- | --- |
| 客户端 | `./release-client.sh` | `release-client.bat` | `ftp/client/` |
| 管理端 | `./release-admin.sh` | `release-admin.bat` | `ftp/admin/` |
| 服务器端 | `./release-server.sh` | `release-server.bat` | `ftp/server/` |
| 开奖服务 | `./release-lottery.sh` | `release-lottery.bat` | `ftp/server/` |

也可在根目录使用 `node scripts/release.mjs client`（或 `admin`、`server`、`lottery`）。脚本从任意工作目录均可运行，构建失败会保留上一份发布文件。生成目录可用于后续部署，脚本不执行网络上传。

管理端可构建并发布到本地 ftp/admin/。服务器端构建输出至 server/dist/。服务器发布包还包含运行时包清单、可用的独立锁文件、`.env.example` 及数据库迁移；真实环境配置不打包。`release-lottery` 和 `release-server` 任选一个即可生成同一服务器发布包。部署后在服务器上将生产配置保存为包目录的 `.env`，在该目录用 `npm run start:lottery` 启动开奖服务，用 `npm start` 启动业务 API。

## 前端使用当前目录的 .env

客户端和管理端均可在对应源码目录复制 .env.example 为 .env，仅填写公开的 VITE_ 参数。运行 `npm run dev:env` 开发，`npm run build:env` 构建，`npm start` 预览已生成的 dist。显式文件中的变量优先于 Vite 的模式文件，已导出的系统变量优先级最高。根目录启动和发布仍按原有模式工作。静态站点更新配置后需要重新构建并部署 dist，禁止上传 .env。

## 启动三端

使用 Node.js 20.12+，先在对应端目录安装依赖，再从根目录运行：

| 端 | Linux / macOS | Windows |
| --- | --- | --- |
| 客户端 | `./start-client.sh` | `start-client.bat` |
| 管理端 | `./start-admin.sh` | `start-admin.bat` |
| 开奖服务 | `./start-lottery.sh` | `start-lottery.bat` |
| 业务 API | `./start-server.sh` | `start-server.bat` |

默认使用开发环境。传入 `production` 切换，例如 `./start-client.sh production` 或 `start-client.bat production`。前端生产模式预览已有 `dist/`，请先运行相应发布脚本；根目录业务 API 和开奖服务生产脚本分别调用 `npm run start:production` 和 `npm run start:lottery:production`。管理端默认端口为 5174，预览端口为 4174。请先按[服务端说明](server/README.md)启动本地 MySQL 与 API。

每端已有 `.env.development`、`.env.production`，并提供同名 `.example` 模板。实际 env 文件被 Git 忽略，新检出项目需复制对应模板。客户端读取环境中的地址、端口和资源路径；会员、代理和代理管理通过同源 /api 使用 MySQL，加拿大 PC28 已按正式开奖结算。
