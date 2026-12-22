# 参考站会员客户端 API 清单

移动版实际请求见 [Network 接口与功能对照](reference-network.md)。2026-12-18 记录 24 项，与下方 7 项重合 2 项。本文保留 PC 站内说明和早期设计草案。

核对日期为 2026-12-07。范围为当前 Chrome 已登录的 PC 会员端，并参考仓库已有的 [客户端功能调研](client-features.md)。站内接口来源为「个人资讯 → 接口文档」和「个人资讯 → Api接口」。[参考站入口](https://zn1s68531569885o.117a.me/pc/index.html#/pl3ky2)

本文记录 **7 个站内文档接口**，并给出 CQ3D 自有接口草案。站内路径及参数来自页面说明，未做网络抓包、实际调用或写入验证。当前会话可查看的注单列表为空，含数据时的行内操作待核。示例使用占位符。

## 1. 页面与接口索引

以下是前端 Hash 路由。开奖 URL 中的查询参数也属于页面导航。

| 页面或入口 | 观察到的路由 | 使用的数据或操作 |
| --- | --- | --- |
| 登录、协议、手机版入口 | 登录页来自既有调研 | 登录和验证码、协议版本与同意、移动入口跳转 |
| 换线 | 当前页弹窗 | 线路列表、延迟测速、刷新及切换 |
| 加拿大PC28 | `#/pcddzsp` | 期次、盘口、赔率、金额预设、选号确认、重复上单、结果走势 |
| 加拿大28(3D)、宾果28(3D)、福彩3D、体彩排列3 | `#/pl3ky2`，切换彩种后共用路由 | 期次、快译、玩法切换、预览、下单、追单、投注记录、停押注单、说明及转投提示 |
| 未结明细 | `#/wjmx` | 未结统计、主单和详单、分页 |
| 今天已结 | `#/jryj` | 已结统计、主单和详单、分页 |
| 报表查询 | `#/baobiaochaxun` | 按日数据、分周汇总、日期下钻；当前会话只见零值汇总 |
| 开奖结果 | 体彩排列3为 `#/kjpl3?frequency=day&roomeng=tcpl3&gametype=pl3&kjDate=20261207&showtype=pl3` | 切换彩种、按日期或期次浏览、分页；其他彩种路由待核 |
| 个人资讯 | `#/grzx` | 会员资料、退水设置、账变明细、Api接口、接口文档、修改密码 |
| 游戏规则 | `#/gamerule` | 按彩种展示规则及开奖说明 |
| 设置 | 当前页弹窗 | 拖动排序、确认 |
| 结果走势 | 当前页弹窗或走势图区域 | 历史期次、号码、和值及走势图 |
| 更多 | `#/morelist` | 系统讯息列表 |
| 退出系统 | 顶部操作 | 结束认证会话 |

## 2. 站内文档接口

站内以 `http://xx.com` 或 `https://xxx.com` 示意主机。实际接入地址、HTTP 状态码及标准错误码表待确认。六个接口来自「接口文档」，最后一个来自「Api接口」。

除明确标注外，表中入参均为必填。`S` 代表 `uuid:string` 和 `sid:string` 两个表单字段，来自登录响应中的 `Uuid`、`Sid`。站内成功示例共用 `{"status":true,"errcode":0,"msg":...}`，`msg` 可为对象、字符串或数组。表单指 `application/x-www-form-urlencoded`。

| 方法和路径 | 作用 | 请求格式与字段 | 成功响应 `msg` |
| --- | --- | --- | --- |
| `POST /frclienthall/login` | 会员登录并取得会话标识 | 表单。 `username:string`、`password:string`、`requrl:string`（当前网址）。网页登录的验证码未出现在该接口说明中 | 对象。 `Uuid:number`、`Sid:string`、`account:string`、`wallettype:string`（cash/credit），另有 `shui_lottery`、`isresetpwd`、`isshiwan`、`weblogo`、`headpicnum` 和 `lastlogin*` 信息 |
| `POST /frclienthall/resetinfo` | 修改密码 | 表单。 `S`、`resettype:string`（`"1"`）、`oldpwd:string`、`newpwd:string`。页面的确认密码用于表单校验 | 字符串，示例为「重置成功」 |
| `POST /frclienthall/getmoneyinfo` | 查询余额、额度和当日盈亏 | 表单。 `S` | 对象。 `unsettleamount`、`jin`、`lotcash`、`todayyingkui` 为数值。 `walletinfos[]` 含 `id`、`walletnamecn`、`walletnameeng`、`wallettype`、`amount`、`amountlimit` |
| `POST /frcomgame/createjsmainorder` | 提交网页主单 | JSON，详见下文 | 主单对象，示例含 `Mainid`、`Uuid`、`PreID`、`MasterID`、`Roomid`、`Expect`、`Createtime`、`UserData`、`Grouplabel`、`Amount`、`Subcount`、`Substate`、`IsSettle`、`Wincount`、`Wininfo`、`Betinfo`、`Expinfo` |
| `POST /frcomgame/getcommonopentime` | 查询当前期次及开封盘时间 | 表单。 `S`、`roomeng:string` | 对象。 `expect:string`、`opentime`、`closetime`、`temaclosetime`、`drawtime`、`nowtime` 为数值时间字段（示例为 Unix 秒），`state:number` 的文档说明为 3 开盘、4/9 封盘；另有 `ti*`、`fu*`、`chedanadvance` 及限额状态字段 |
| `POST /frclienthall/getuserlotgamestatistic` | 按日期范围汇总各彩种盈亏 | 表单。 `S`、`begindate:string`、`enddate:string`，示例为 `YYYYMMDD` | 数组。成员含 `uuid`、`roomid`、`nameeng`、`namecn`、`ordernum`、`orderamount`、`settlednum`、`settledwager`、`youxiaojine`、`zhuanshui`、`profitwager`、`yingkuijieguo`，分别提供身份、彩种、笔数、下注及已结金额、有效额、退水、派彩和盈亏 |
| `POST /frcomgame/apiorder` | 会员外部系统自动下单，按 API 开通及白名单状态使用 | 文档未注明 Content-Type。 `apitoken:string`、`roomeng:string`、`pan:string`（A–E）、`arrbet:string`（JSON 数组的字符串）、`timestamp:int`、`token:string`（验签值） | 主单对象。示例含 `Mainid`、`Uuid`、`Roomid`、`Expect`、`Createtime`、`UserData`、`Amount`、`Subcount`、`Substate`、`IsSettle`、`Wincount`、`Wininfo`、`Betinfo`、`Expinfo`；后两项示例为 JSON 字符串 |

表单示例为 `uuid=<UUID>&sid=<SID>&roomeng=tcpl3`。响应示例为 `{"status":true,"errcode":0,"msg":{"expect":"26327","opentime":1796690000,"closetime":1796690100,"drawtime":1796690110,"nowtime":1796690050,"state":3}}`，其中时间为示意值。

### 网页下单请求

| 字段 | 文档约定及待核项 |
| --- | --- |
| `uuid`、`sid` | 参数表均为 string，JSON 示例中 `uuid` 为 number |
| `roomeng`、`pan` | 彩种标识、盘口，string |
| `shuitype` | 固定为 0。参数表写 string，示例传 number |
| `arrbet` | 逻辑值为投注项数组，但 JSON 线传字段为字符串。文档给出 JSON 序列化 → UTF-8 → gzip → Base64。文字示例和提交样例使用的对象结构需进一步核对 |
| `grouplabel` | 标签字段，文档示例使用空字符串 |
| `kuaiyidata`、`userdata` | 快译文本与下单原文，可空。文档说明非空 `userdata` 走同类编码流程，序列化细节待确认 |
| `timestamp`、`token` | 时间戳（number）及 MD5 校验字段（string）。签名参与字段、序列化结果和兼容行为须以接口方说明与测试为准 |

### 外部下单请求

`arrbet` 的逻辑成员由 `id:number` 和 `money:number` 组成，连码类额外带逗号分隔的 `num:string`。站内提交示例的一项字段名与参数说明冲突，且返回参数表的大小写与示例不同。接口页说明验签使用 `apitoken`、时间戳及平台提供的验签密钥。当前账号页面显示 API 未开通、白名单未绑定，实际域名、签名测试向量、玩法 ID、金额单位及错误码均待接口方确认。网页下单与自动下单的 `arrbet` 编码各有约定。

## 3. CQ3D 建议接口

以下路径为设计草案。基址建议 `/api/v1`，写入请求用 JSON，查询参数放 URL query。除登录、验证码及公开配置外使用会员会话。成功体建议 `{"data":...}`，分页的 `data` 为 `{items,page,pageSize,total}`，错误体建议 `{"error":{"code":"ISSUE_CLOSED","message":"本期已封盘","requestId":"req_example"}}`。表中的 `? ` 表示可选字段。日期用 `YYYY-MM-DD`，时间用带时区的 ISO 8601，期号、号码串和长 ID 用字符串，保留前导零。金额、赔率及百分比用十进制字符串，币种另以 `currency` 表示。

### 3.1 会话、账户与配置

| 方法与路径 | 作用 | 入参 | 返回 `data` |
| --- | --- | --- | --- |
| `GET /auth/captcha` | 获取网页登录验证码 | 无 | `{challengeId,imageUrl,expiresAt}` |
| `POST /auth/login` | 登录会员，建立会话 | `{username,password,challengeId,captchaCode}` | `{accountId,account,sessionExpiresAt,agreementRequired}` |
| `POST /auth/logout` | 注销当前会话 | 无 | `{loggedOut:true}` |
| `GET /agreements/current` | 展示当前协议版本 | 无 | `{version,title,content}` |
| `POST /me/agreements` | 记录会员同意的版本 | `{version}` | `{version,acceptedAt}` |
| `GET /me/profile` | 会员资料和状态 | 无 | `{accountId,account,status,walletType}` |
| `GET /me/balance` | 账户卡片和额度明细 | 无 | `{todayProfit,available,unsettledAmount,currency,wallets:[{id,name,type,amount,limit}]}` |
| `POST /me/password` | 更新密码 | `{oldPassword,newPassword}` | `{updated:true}` |
| `GET /me/ledger` | 查账变明细 | `page,pageSize,from?,to?,walletType?,transactionType?` | 分页。行含 `{occurredAt,walletType,transactionType,before,delta,after,currency}` |
| `GET /me/rebates` | 查询玩法退水、赔率与限额 | `gameCode,market?` | `{gameCode,market,version,items:[{playCode,rebateRate,maxRebateRate,odds,minPerItem,maxPerItem,maxPerIssue}]}` |
| `PUT /me/rebates` | 保存某彩种盘口退水 | `{gameCode,market,version,items:[{playCode,rebateRate}]}` | 更新后的退水表和版本 |
| `GET /me/preferences` | 恢复排序、预设、快译偏好 | 无 | `{gameOrder,quickAmounts,quickEntryOptions,soundEnabled}` |
| `PATCH /me/preferences` | 保存已修改的偏好项 | 上一行返回字段的子集 | 更新后的偏好 |
| `GET /me/api-access` | 展示外部接口开通、API 地址及白名单状态 | 无 | `{enabled,endpoint,tokenMasked,allowlistStatus}` |
| `GET /announcements` | 弹层、滚动公告及更多列表 | `page,pageSize` | 分页。行含 `{id,title,content,publishedAt}` |
| `GET /lines` | 获取可选线路和测速地址 | 无 | `{currentLineId,items:[{id,name,url,healthUrl}]}` |

换线由客户端对配置的健康检查地址测速，并按配置跳转。是否跨域续接会话待确认。接口文档、操作说明可随应用发布为静态内容。协议拒绝可返回登录页，清空当前会话。

### 3.2 彩种、玩法与开奖

| 方法与路径 | 作用 | 入参 | 返回 `data` |
| --- | --- | --- | --- |
| `GET /games` | 五彩种导航及可用状态 | 无 | `[{code,name,kind,enabled,markets}]` |
| `GET /games/{gameCode}/markets` | 彩种各盘口、玩法、可选项、赔率及限额 | `market?,playCode?` | `{version,items:[{market,playCode,name,options:[{id,label,odds}],limits}]}` |
| `GET /games/{gameCode}/issues/current` | 当前期次与倒计时，支持轮询 | 彩种路径参数 | `{issue,opensAt,closesAt,drawsAt,serverTime,status,redirectNotice?}` |
| `GET /games/{gameCode}/draws/latest` | 顶部最新开奖 | 彩种路径参数 | `{issue,drawnAt,numbers,sum,span,labels}` |
| `GET /games/{gameCode}/draws` | 开奖结果页查历史 | `date?,issue?,page,pageSize` | 分页。每行含最新开奖字段及各位置大小、单双、质合 `positions` |
| `GET /games/{gameCode}/trends` | 结果走势、路珠、大路及长龙 | `dimension,view,limit?,beforeIssue?` | `{items,counts,streaks}`，分别为时序点、分类数量和连续期次统计 |
| `GET /games/{gameCode}/rules` | 按彩种加载规则和快译操作说明 | `section?` | `{version,title,sections:[{id,title,content}]}` |

加拿大PC28 的和值、两面、过关、色波、豹顺对、定位及观察到的「百家乐」分类共用玩法接口。3D 页的两面、独胆、双飞、组选三/六、一/二码定、直选、和值跨度、沾边赖、全复式和全胆拖以玩法编码区分。各彩种支持项由配置返回，玩法规则仍需逐项确认。

### 3.3 录入、注单和报表

| 方法与路径 | 作用 | 入参 | 返回 `data` |
| --- | --- | --- | --- |
| `POST /order-previews` | 生成快译或手工选号的预览及校验结果 | `{gameCode,issue,market,source,text?,items?,label?}`。快译传 `text`，手工传 `items`，每项含 `playCode,selection,amount` | `{previewId,expiresAt,items,count,totalAmount,warnings,lineErrors:[{line,column,code,message}]}` |
| `POST /orders` | 确认提交主单。适用于手工选号及快译 | `{previewId}`，请求头 `Idempotency-Key` | `{orderId,issue,status,acceptedCount,acceptedAmount,rejectedCount,rejectedAmount}` |
| `GET /orders` | 投注记录、未结主单、已结主单及最近一单 | `gameCode?,issue?,state?,result?,keyword?,from?,to?,page,pageSize` | 分页。主单行含 `{orderId,createdAt,gameCode,issue,sourceText,label,count,amount,winCount,payout,rebate,profit,status,note}` |
| `GET /orders/{orderId}` | 查主单详情、小票及重录所需数据 | 主单路径参数 | 主单、金额汇总、小票数据及可重新预览的选号快照 |
| `GET /order-items` | 查已结/未结详单及停押限注明细 | `orderId?,gameCode?,from?,to?,state?,page,pageSize` | 分页。行含 `{itemId,orderId,createdAt,selection,market,odds,requestedAmount,acceptedAmount,rejectedAmount,rejectReason,reverseText,status}` |
| `GET /orders/summary` | 投注记录今日汇总及未结、已结统计 | `gameCode?,date?,state?` | `{count,amount,winCount,payout,rebate,profit,byGame}` |
| `GET /reports/daily` | 获取日报及分周总计 | `from,to,gameCode?` | `{days:[{date,orderCount,amount,effectiveAmount,rebate,profit}],totals,weekTotals}` |
| `GET /reports/games` | 按彩种汇总盈亏；报表按日下钻时可同日查询 | `from,to,gameCode?` | `[{gameCode,orderCount,amount,settledCount,settledAmount,effectiveAmount,rebate,payout,profit}]` |
| `GET /chases` | 若纳入追单功能，读取任务及状态 | `gameCode?,status?,page,pageSize` | 分页。行含 `{chaseId,gameCode,status,totalIssues,completedIssues}` |
| `POST /chases` | 若纳入追单功能，创建按期任务 | `{previewId,issueCount,multipliers,stopOnWin}`，请求头 `Idempotency-Key` | `{chaseId,status,nextIssue}` |
| `PATCH /chases/{chaseId}` | 若纳入追单功能，更新任务状态 | `{action}`，动作枚举待确认 | `{chaseId,status,nextIssue}` |

`result` 可设计为 `won`、`lost`、`refunded`、`rejected`，或省略查询全部。日期筛选按业务日转换为时间区间，统一「今天已结」和报表下钻口径。

生成接口只返回预览。确认写入时服务端重新校验期次、赔率版本、额度和限额，并按幂等键处理重试；建议分别用 401、403、409、422 表达会话失效、无权限、期次/版本冲突、输入或业务校验失败。当前 Mock 的「生成后自动下注」打开确认窗口。自动提交、跨彩种转投、撤单及停押后的行内操作须先确定业务契约。停押限注明细与追单任务状态分别建模。

新标签、清空、快捷金额应用、重置、选号切换、日期和分页控件、倒计时、自动复制小票、批量复制反译可由客户端完成。重复上次下单复用最近主单与预览，提交继续走统一入口。导航切换、弹窗关闭和手机版链接可直接使用页面路由。

## 4. 待补证事项

- 参考站网页实际请求的主机、会话机制、完整路径、请求和响应样本，以及限速、分页和错误码。
- 每一彩种的玩法 ID、盘口可用值、赔率版本、金额单位、退水上限、开奖属性、封盘与业务日口径。
- 有数据时的主详单详情、报表下钻、复制及行内操作，追单创建、停押、恢复和跨彩种转投的条件。
- API 白名单配置主体、签名算法的精确输入、过期重放规则及开通环境。CQ3D 是否提供外部自动下单接口属于独立待确认事项。
