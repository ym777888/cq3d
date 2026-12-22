# 参考站网络接口与 CQ3D 功能对照

按操作顺序查看 [移动版加拿大 PC28 下单与结算核对](pc28-order-flow.md)。

2026-12-18 在 Chrome 首个页签的开发者工具 Network 面板核对。当前页面是移动版加拿大 PC28（`/mbd/index.html#/game/pcdd`）。面板累计含 6,400 多条记录，期间仍在轮询。按方法和路径合并重复请求，共 **24 项**，含 20 个 POST、1 个普通 GET、2 个 GET 事件流和 1 个 WebSocket。与 [PC 站内说明](reference-api.md) 的 7 项合并去重后共 **29 项**。

本次只读已有流量，检查了 All、Fetch/XHR、Socket 和方法筛选。反选已知路径后复核剩余记录，排除了两个 HTML 入口、头像等图片、脚本、样式、音频、字体及浏览器生成的资源。没有重放请求、提交订单、发送聊天或修改账号。没有保留 HAR、请求头、参数值或消息正文。

## 如何读表

- 方法、路径和字段名来自 Network。每项记录抽查样本中可见的字段，未核实必填性、所有参数组合、完整响应及错误码。用途按页面和命名归类，标有“待核”的条目暂不作为确定需求。
- `S` 代表 `uuid`、`sid` 两个字段。除 GET 和 WSS 查询字段外，字段取自 Payload。主站业务路径与聊天服务分开记录。两种聊天通道的分工待核。
- “部分”表示本地已有部分业务处理，“演示”表示界面或模拟数据，“未见”表示没有查到对应实现，“待核”表示证据不足。后续按用户能完成的操作、数据口径和状态变化验收，路径可以不同。

## 大厅、配置和会员

| 编号 | 方法与路径 | 观察字段 | 功能与本地差距 |
| --- | --- | --- | --- |
| 01 | `POST /frclienthall/getcompanyconfig` | S、requrl | 已读取 MySQL 彩种配置及公告，未按域名切换站点。 |
| 02 | `POST /frclienthall/geturlconfig` | requrl | 主线路已实际测速，备用线路未配置。 |
| 03 | `POST /frclienthall/getgamelist` | S、official | 彩种配置与会员排序来自服务端。 |
| 04 | `POST /frclienthall/getnoticeinfo` | S、showtype、gametype | 管理员发布和撤回公告已与会员端联调。 |
| 05 | `POST /frclienthall/getusersetlabel` | S | 快译和订单可保存标签，参考站标签的独立含义待核。 |
| 06 | `POST /frclienthall/getshengxiaoballs` | 未见 Payload | 生肖与号码映射用途待核，当前五彩种未使用。 |
| 07 | `POST /frclienthall/getgamewalletinfos` | S | 从会员钱包读取余额，无多钱包划转。 |
| 08 | `POST /frclienthall/getmoneyinfo` | S | 余额、未结和流水来自正式数据。 |
| 09 | `POST /frclienthall/gettodaywinlost` | S、token、timestamp | 已按北京时间结算日汇总，排除撤单、未结。退水仅预估。 |
| 10 | `POST /frclienthall/getlotmainorderinfos` | S、state、pagenum、pagecount、begindate、enddate、roomeng | 查询正式订单，服务端分页待补充。 |
| 11 | `POST /frclienthall/geterrsuborderinfos` | S、state、pagenum、pagecount、begindate、enddate、roomengs | 已展示停押追单数，是否等同异常子单待核。 |

## 期次、赔率与开奖

| 编号 | 方法与路径 | 观察字段 | 功能与本地差距 |
| --- | --- | --- | --- |
| 12 | `POST /frcomgame/getcommonopentime` | S、roomeng | 已有运营时段配置，未接入实时期次。 |
| 13 | `POST /frcomgame/getcommongroupodds` | S、groupnames、pan、roomeng | 读取启用的规则，未接入实时盘口。 |
| 14 | `POST /frcomgame/getopencode` | S、roomeng | 仅展示已发布的开奖。 |
| 15 | `POST /frcomgame/getlotteryhis` | S、pagenum、pagecount、roomeng、begindate、enddate | 历史来自已发布的开奖记录。 |
| 16 | `POST /frcomgame/getrandomnum` | S、roomeng | 随机数字用途待核，未作为开奖或机选依据。 |
| 17 | `POST /frcomgame/getfutistats` | S、begindate、enddate | 已有两周及按日、彩种报表，参考站具体指标待核。 |
| 18 | `GET /frcomgame/sseconn` | S、roomid | 未接入游戏 SSE。 |

## 房间及聊天服务

| 编号 | 方法与路径 | 观察字段 | 功能与本地差距 |
| --- | --- | --- | --- |
| 19 | `POST /frchat/getchatlist` | S、roomid、lastid | 最近三期已发布开奖，无下注推送。 |
| 20 | `GET /frchat/chatconn` | S、roomid | 本地通过 WebSocket 推送，未使用 SSE。 |
| 21 | `POST /frclienthall/getchattoken` | S | 聊天复用会员会话，未签发独立聊天令牌。 |
| 22 | `GET /v1/chat_user/info` | 未见查询字段 | 房间展示脱敏昵称，复用会员资料。 |
| 23 | `POST /v1/chat_friend/list` | page、pageSize | 指群成员列表。按当前需求不开放名单查询或好友操作。 |
| 24 | `WSS /chat` | 有无查询参数两种样本，带参时见 app、x | 参考站握手见 101。本地使用同源 WebSocket /api/room/live 按彩种推送，协议独立设计。 |

## 仅见于 PC 站内说明

08、12 同时出现在两份资料中。其余五项仅有 [站内接口说明及参数](reference-api.md#2-站内文档接口)，本轮日志没有观察到。以下列出方便统一验收。

| 编号 | 方法与路径 | 功能与本地差距 |
| --- | --- | --- |
| 25 | `POST /frclienthall/login` | 会员登录、注册、验证码与会话已接入。 |
| 26 | `POST /frclienthall/resetinfo` | 修改密码页仅提供改密表单，改密后旧会话及只读令牌失效。 |
| 27 | `POST /frcomgame/createjsmainorder` | 已关闭交易写入。 |
| 28 | `POST /frclienthall/getuserlotgamestatistic` | 使用正式订单汇总。 |
| 29 | `POST /frcomgame/apiorder` | 只读 API 提供资料和正式订单，不开放外部下单。 |

## 本地核对入口

- [服务端路由](../server/src/app.js) 与 [订单查询](../server/src/orders.js) 可核对会话、查询及已关闭的操作。
- [客户端入口](../client/src/App.vue)、[移动首页](../client/src/components/MobileApp.vue)、[游戏页](../client/src/components/MobileGameBoard.vue)、[游戏目录](../client/src/catalog.ts) 可核对菜单、额度、公告、停押、聊天和选号。
- [订单](../client/src/components/OrdersPage.vue)、[报表](../client/src/components/ReportsPage.vue)、[开奖结果](../client/src/components/ResultsPage.vue)、[个人资料](../client/src/components/ProfilePage.vue) 可核对列表、筛选与设置。

后续新增样本时记录页面、触发动作、方法、路径、字段名和脱敏响应结构，按编号更新对应实现和测试证据。未访问的页面、其他身份、未触发的写操作和 WebSocket 消息帧不在本次覆盖范围。
