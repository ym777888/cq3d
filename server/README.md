# CQ3D 业务与开奖服务

Node.js 20.12+、Express、ws 和 mysql2。身份、注册绑定、运营配置和业务查询共用 MySQL。

## 本地运行

1. 在 server 目录执行 `npm ci`，从示例建立对应环境文件。
2. 启动本机常规 MySQL 服务，使用 `127.0.0.1:3306` 的 `cq3d` 数据库。新环境先建立 utf8mb4 空库，按[迁移说明](../database/migrations/README.md)执行唯一的 cq3d.sql。在本地 `.env.development` 设置 DATABASE_URL，用户名和密码中的特殊字符需要 URL 编码。生产环境单独配置。启动时检查版本，不会创建或切换到私有数据库。
3. 从根目录分别启动 `./start-lottery.sh`、`./start-server.sh`、`./start-client.sh`、`./start-admin.sh`。前端 Vite 代理将同源 /api 转发到服务端，可用 VITE_API_PROXY 指定本机地址。
4. 在本机访问管理端 #agents，首次初始化管理员，登录后创建代理。使用代理邀请码进行会员注册。开发环境以外禁用网页初始化。

## 测试和发布

在 server 目录执行 `npm test`，通过 bash 和 MySQL 命令行创建临时实例，验证空库、旧库和重复执行时的数据保留，再运行 HTTP 和 WebSocket 集成测试。仅检查数据库可执行 `npm run db:check`。

根目录 `./release-server.sh` 或 `./release-lottery.sh` 生成同一份 `ftp/server/`，Windows 使用对应的 .bat 脚本。生产模式必须明确提供数据库连接、使用已迁移的 MySQL 库、HTTPS 和同源 /api 反向代理。部署环境加载 DATABASE_URL 后使用 `node dist/operator.js 管理员账号` 从受保护的标准输入读取初始密码并创建管理员，避免在参数或日志中写入密码。根目录业务生产脚本执行 npm run start:production。

## 会员接口

站内请求使用 POST、JSON、同源会话和 X-CQ3D 请求头。会员身份固定为 member。资源归属从会话读取，写请求额外传当前登录名 account 校验跨标签切换。

| 路径 | 功能 |
| --- | --- |
| /api/account | 账号、设置、公告、彩种、站内时间、已发布开奖及正式订单、追单、账变快照 |
| /api/password、/api/recoveryCode、/api/recover | 修改密码、预生成单次恢复码、验证恢复码和验证码后重置密码 |
| /api/avatar | 保存当前会员头像编号 avatar（0～47），不广播给房间 |
| /api/preferences | 快捷金额、排序与分类退水 |
| /api/adjustBalance | 管理员提交 member、revision、非零有符号整数字符串 delta（最多 13 位，负数扣减） 和 reason。版本冲突返回 409 |
| /api/operations、/api/configure | 管理员查询运营数据、修改彩种和公告 |
| /api/pcBook | 会员查询已启用的加拿大 PC28 选项。管理员查询完整目录 |
| /api/setPcRule | 管理员设置选项赔率、单注上下限和启用状态，保存审计 |
| /api/submit | 仅会员，限正式开盘中的加拿大 PC28。按会员和请求编号去重，事务扣款并写未结注单与流水，见[下单说明](../docs/pc28-order-flow.md) |
| /api/cancel、/api/settle、/api/task | 会员手动操作关闭，返回 403。加拿大 PC28 由服务端自动结算 |
| /api/room | 返回本人订阅标识、当前期号、阶段、截止毫秒时间及最近三期已发布开奖，不下发名单 |
| /api/monitor | 管理员只读游戏监控，返回调度心跳、阶段与时间、去重在线、当期非撤单统计、上期开奖结果及告警，轮询不续期 |
| /api/cycles | 管理员查询全部彩种的当前阶段和服务器时间，轮询不续期 |
| /api/access | status、issue、revoke。签发需当前密码，凭据仅返回一次 |

独立只读接口为 GET /api/readonly/profile 和 GET /api/readonly/orders，后者支持 page、size，默认每页 20 条，最多 100 条。仅接受 Authorization 请求头中的 Bearer 凭据。生产环境使用 HTTPS，代理及应用日志不得记录认证头、请求体或凭据。

## 群聊连接与验证

同源 `POST /api/room` 返回历史和订阅游标。浏览器通过 `/api/room/live` 建立 WebSocket，沿用会员 HttpOnly Cookie。只支持 subscribe 和 leave 控制消息。业务写入沿用 HTTP。

生产使用 HTTPS 和 WSS。反向代理须向同一 Node.js 进程转发该路径的 HTTP/1.1 升级请求，保留原始 Host（含非默认端口）、Origin、Cookie，传递 Upgrade 与 Connection 头。代理空闲超时建议至少 90 秒。发布时按锁文件安装依赖，确保包含 ws。

在 server 目录执行 `npm test` 检查集成流程。`ROOM_LOAD=1 npm test` 可额外验证千人连接与房间事件。

## 本机聊天室测试

本机开发 Admin 的「房间管理」通过 /api/rooms 查询各彩种状态，通过 /api/roomTest 按 game 和布尔值 enabled 开关测试。只允许本机已登录的管理员操作。开关默认关闭。服务端每个彩种独立循环，空房、管理员离开或会话到期不停止。server/room-tests.local 仅保存启用的彩种和起始时间，开发服务重启后恢复。每轮测试成员和记录只在内存保留，关闭即清除。换期时保留最近三个有测试消息的往期记录，重启后记录清空。正式包不带测试生成器。

本机开发客户端在现有房间自动接收测试动态。测试状态和控制按钮仅在 Admin 房间管理显示。复用原有会员 WebSocket，测试数据与真实成员和正式游标分离，不写入业务表。

测试跟随彩种统一状态机，仅开盘阶段发送。每轮随机 3～10 名成员。初次发送后间隔 1.2～5.2 秒。服务端每次发送前查询玩法配置，在启用玩法的限额中取整数。空配置彩种使用 1～100 的测试范围，已有配置但全部停用时不生成。测试开关不改变彩种启停、时段或真实期次。

## 开奖接口

服务端 DRAW_API_KEY 使用 32 字节随机值的 Base64 正文。首次保存自定义地址前在对应的私有环境文件配置并重启。独立安全备份，跨环境还原数据库时使用相同密钥。不要记录请求正文或上游 URL。仅管理员编辑时通过 POST /api/editDrawApis 传入 game 读取该彩种的两个完整地址。响应禁止缓存，常规列表和会员接口不返回自定义地址原文。

管理员 POST /api/drawPreview 传 game、mode（latest 或 date）及日期查询所需的 date（YYYYMMDD）。以 GET 请求公网 HTTP(S)，最多读取 1 MiB，不跟随重定向。带凭据时建议使用 HTTPS。仅原博易网试用模板从 BYW_TRIAL_TOKEN 取值。自定义地址不使用试用凭据，预览结果不落库。

## 正式开奖同步

启用彩种后，开奖服务按各自最新、日期接口独立选择正式源。已适配博易网 api1.byw.bet 的 /api JSON，两个加拿大彩种使用 130，宾果 136，福彩 3D 使用 21，体彩排列 3 使用 25。试用接口不自动采集，其他协议需另行适配。相同请求合并。最新查询使用 HTTPS 请求五期和下一开奖时间，日期查询兼容 {date} 和固定八位日期，原始配置保持不变。近 15 个北京时间自然日按来源查缺补漏，同一源的历史请求至少间隔 16 秒。

发布记录沿用 periods 与 draw_results。正式开奖提交后，开奖进程执行 PC28 结算和派奖，未启用分成。接口失败退避重试，群聊只展示已验证的号码。重启优先使用已有排期。客户端只访问本站 HTTP 和 WebSocket，服务端不广播接口凭据。

## 双进程部署与维护

1. 首次切换先停用内置采集的旧版 API，按迁移说明升级到版本 20。两个进程加载同一 DATABASE_URL 和 DRAW_API_KEY，使用同一数据库。生产包以 package.json 所在目录为工作目录，可从 .env.production.example 创建 .env 并填写生产配置。发布包 npm 启动命令要求当前目录存在 .env，已注入的环境变量优先。显式传入 --env-file 时跳过默认 .env。分别运行 `npm run start:lottery` 和 `npm start`，独立守护。源码目录也可分别执行 `./start-lottery.sh production` 和 `./start-server.sh production`。
2. 开奖进程不监听端口，每库只允许一个实例。先启动开奖进程再启动 API。在「游戏监控」检查开奖服务在线、心跳、最近采集、失败次数、待核查日期和待结算订单。API 维护只重启业务进程，保留开奖进程及其依赖目录。开奖进程开发模式不自动重载，修改采集代码后单独重启。
3. 开奖服务离线或心跳过期时停止受理。已运行的开奖进程遇数据库断线会重连。数据库或整机停机期间不能保证连续采集，恢复后自动检查 15 天内缺口并补结。PC28 近期缺口同时读取已适配的博易网加拿大 28 网页核对，号码使用正式日期 JSON。网页不可用时保留正式日期接口，数据冲突时该批补采失败并重试。

## 开奖服务控制

从管理端「开奖服务」查看最近 15 天采集摘要。管理员 POST /api/lotteryStatus 支持按 kind、result 和 page 查询，每页 20 条，轮询不续期。POST /api/restartLottery 需提交当前实例标识，操作写入审计。仅启动 lottery.js，勿单独守护 lottery-worker.js。启动器只对约定的重启退出码重建工作进程。离线、心跳超时或启动器已退出时，需在服务器检查启动脚本或进程管理器。重启期间暂停新投注，恢复后继续补采和结算。

## 管理员页面会话

管理端与 API 一起更新。管理员登录签发浏览器会话 Cookie 和标签页凭据，服务端验证组合摘要。POST /api/activity 每 5 分钟自动保活，不要求人工操作。连续 30 天没有保活时会话过期，退出或账号禁用后心跳无法恢复权限。无需数据库结构变更。

## 会员浏览器会话

版本 18 起，会员登录和注册响应使用 HttpOnly 会话 Cookie，remainingSeconds 为 null。HTTP、WebSocket 握手和心跳共用同一有效期判断，仅会员可没有固定截止时间。保留旧版会话的时间限制。关闭浏览器不会向 API 发送可靠注销事件，服务端摘要可能保留，主动退出撤销当前会话，改密或找回密码撤销该会员所有会话。代理和管理员策略独立。

## 业务 API 连通性检查

浏览器直接访问 `GET /api/health`，无需登录或自定义请求头。成功返回 HTTP 200 和 `{"ok":true}`，禁止缓存，不创建会话。仅验证请求能抵达业务 API，数据库和开奖服务状态需另行检查。
