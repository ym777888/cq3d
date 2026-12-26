# MySQL 初始化和生产升级

空库和旧库均完整执行 [cq3d.sql](cq3d.sql)。发布包中的路径为 `ftp/server/database/migrations/cq3d.sql`。脚本以当前选中的数据库为目标，不创建数据库或切换库。

## 生产操作

1. 备份目标库，选择维护窗口。首次部署先建 utf8mb4 空库。初始化及版本 18 以前的升级需要 MySQL 8.0.16+，完整版本 18 及以上的 MySQL 5.7 库可继续升级。执行账号需有建表、修改结构、查询、插入、更新及创建、执行、删除迁移存储过程的权限。保留过程名 `cq3d_apply_schema_updates` 供脚本专用。
2. 在 Navicat 中右键目标数据库，选择「运行 SQL 文件」，以 UTF-8 运行整个文件，遇错停止。使用支持 DELIMITER 的执行器，避免拆开执行。命令行可在项目根目录运行 `mysql -u 用户名 -p 目标库 < database/migrations/cq3d.sql`。
3. 核对结果中的 target_schema、previous_version 和 current_version。当前版本为 30，已在版本 30 的库重复运行会显示 30 → 30。可另查 `SELECT DATABASE(), MAX(version_no) FROM schema_versions`。

## 版本表检查

升级过程直接读取 schema_versions，只有 MySQL 返回 1146 才进入空库检查。权限或列结构异常按 MySQL 原错误处理。若报 1644 且提示目标库非空、缺少版本表，请在同一连接核对 `SELECT DATABASE(), VERSION()` 和 `SELECT COUNT(*), MIN(version_no), MAX(version_no) FROM schema_versions`。不要手工补版本或删除现有表。旧版过程不会显示库名，使用最新版完整脚本重新创建过程。

## 数据保护和边界

- 版本 27 新增 games.draw_config，按既有彩种初始化采集规则，只填充空配置。draw_results 和 lottery_fetch_logs 的 digits 扩至 16 位，MySQL 8.0.16 起同时更新结果数字约束。升级前备份上述三表和 schema_versions。原始期号、号码、接口、启停、赔率不变。同步发布管理端、业务 API 和开奖进程。
- 版本 26 保留原 games.family，允许新增时为空。draw_results 和 lottery_fetch_logs 的 digits 扩为五位，MySQL 8.0.16 以上同时校验三位或五位数字。仅对仍停用、待确认且周期为默认 180 秒的重庆时时彩设置北京时间 00:10 至 23:50 和 1200 秒周期。分段休市由新版开奖进程执行。保留启停、提前封盘值、接口、规则说明和赔率。升级前备份，升级后同步更新双进程与两端页面。
- 版本 25 新增 members.round_limit，默认 NULL，已有会员沿用全局限注。个人限额优先于全局每轮限注，不影响单注限额。升级后同步更新业务 API、开奖服务、管理端和客户端。
- 版本 24 新增投注参数 `bet.round`（每轮限注），默认空值表示不限，已有同名参数保留。为 order_batches 添加会员、彩种、期号联合索引。大表请预留建索引时间。升级后更新 API、开奖服务和管理端。
- 若旧版脚本在「第一球」附近报 1064，请备份后重新完整执行修订版脚本。版本 23 改用 UNION ALL，兼容 MySQL 5.7 的存储过程解析，无需手工更改版本号。
- 版本 23 为四个 3D 房间分别补齐 74 项聊天玩法，缺失项默认启用，单注 1–100000 元并受全局限额约束。已有项保留原配置。升级后同步更新 API、开奖服务、管理端与客户端。
- 版本 22 将原 payment_channels.settings.site 移至全局参数 payment.callbackUrl。先把旧站点按通道编号保留在 payment_site_history 供迁移核对，再移除配置中的 site，不改订单快照。已有同名参数保持原值。只有一个不同的非空站点时自动沿用，多个或没有时留空。升级后在「参数配置」核对支付回调域名，空值暂停新在线充值。更新 API、开奖服务及管理端。
- 版本 21 新增 payment_channels，默认开启线下充值、关闭梧桐支付。fund_requests 增加可空的支付订单号、配置快照、商户交易流水，订单和流水各自唯一。MySQL 8 将原人工审核人约束扩展到系统到账，5.7 由业务层校验。历史记录不变。先升级数据库再更新两个进程。通道配置和在线订单快照含明文商户 API Key，限制数据库及备份访问。
- 版本 20 新增 global_parameters 和八个初始参数。参数键区分大小写，参数值为 LONGTEXT。重跑保留已经编辑的值和自定义项，不改动订单、钱包或审核记录。升级后更新业务服务和开奖服务。
- 版本 19 新增 fund_requests，ledger_entries.kind 末尾追加四个充提类型，并增加 frozen_delta，旧行默认为 0。钱包原余额不变。先迁移再更新服务。首次初始化和 18 以前的升级仍需 MySQL 8.0.16+。已具备完整版本 18 结构的 MySQL 5.7 库可以直接执行同一文件升级，跳过旧版不支持的历史语法。5.7 不强制执行 CHECK，金额、余额和状态必须经业务服务校验。此兼容路径不代表全部功能支持 5.7。
- 版本 18 允许会员浏览器会话的 auth_sessions.expires_at 为空。检查约束要求代理和管理员仍有明确失效时间。旧会话保留原值，会员重新登录后使用新策略。先完整迁移再更新 API。
- 版本 17 为 lottery_fetch_logs 增加可空的 expected_period，并在 outcome 枚举末尾增加 waiting。保留历史日志，不推测旧请求的预期期号。迁移后更新业务 API 并重启开奖工作进程。
- 版本 16 为 lottery_runtime 增加 restart_target、restart_at 两个可空字段并新建 lottery_fetch_logs。升级保留配置、订单、历史开奖结果和当前快照。迁移后更新 API 与开奖入口，首次切换需在服务器重启开奖入口。
- 版本 15 新建 lottery_runtime 单行快照和配置版本，保留既有期次、账务和配置。切换前停止内置开奖的旧版 API，完成迁移后先启独立开奖进程，再启新版 API。
- 版本 14 将运营时段精度扩展到秒，支持按 PDT/PST 运行和两款日开奖彩种的 24 小时参考窗口。仅更新匹配旧参考时段的配置，保留自定义模式、非默认周期及封盘参数、启停、规则正文和历史期次。详见设计记录。
- 版本 13 将 games 的 latest_draw_api 和 dated_draw_api 扩容到 TEXT，原有模板保持不变。自定义地址加密保存，迁移其他环境时须同时安全迁移 DRAW_API_KEY。
- 版本 12 为 games 增加 latest_draw_api 和 dated_draw_api。仅初始化五个彩种缺失的博易网试用 JSON 模板，保留已有设置及会员可见的官方查询网址。凭据单独在服务端配置。
- 版本 11 为 games 新增可空的 calculation_rules 和 betting_rules 两个 TEXT 字段。各列独立检测，重跑保留已有说明。升级后再启动新版服务。
- 版本 10 增加 games.cycle_seconds 和 periods.site_generated 及按彩种、来源、开奖时间查询的索引。已有期次标记为外部排期。已有启停、时段、封盘提前量和开奖结果保持不变。生成周期的初值为加拿大两款 180 秒、宾果 300 秒、福彩 3D 和排列 3 各 86400 秒。若旧封盘提前量较长，初始周期至少比其多 5 秒。升级后服务启动即对启用的彩种排期。

- 按顺序补齐未执行的版本。非空库缺版本表、版本断档或超前时停止。脚本假定已登记版本的结构完整，手工改动造成的差异需另行核对。
- 版本 5 升至 6 时暂停注册及代理创建。已符合六位格式的码继续保留。旧格式邀请码按原业务规则换发六位码，原码和对应新码保存在 cq3d_invite_history，旧邀请链接需更新。代理和会员的关联保持不变。
- 运行时使用数据库级命名锁。MySQL DDL 会隐式提交，整个文件无法一次性回滚。失败时先核对报错、已写版本和实际结构，修复原因后再运行完整文件。切勿手动清空版本表。
- 在同一文件的 end versions 标记前追加版本块并更新 latest。服务端目录下的 `npm run db:check` 使用独立的临时 MySQL 实例验证，无需连接业务库。旧命令 `npm run db:snapshot` 兼容为相同检查，不再生成文件。

## 表关系和约束

| 业务 | 数据表 | 关键约束 |
| --- | --- | --- |
| 用户与授权 | operators、members、api_grants | 后台与会员账号分离，密码只存哈希，API 令牌只存摘要 |
| 彩种与期次 | games、play_rules、periods、draw_results | 彩种内期号唯一，每期最多一个三位结果，原始来源和转换版本独立保存 |
| 订单 | chase_tasks、order_batches、orders | 会员请求键去重，追单每期最多一个批次，逐注保存选号、赔率及退水快照 |
| 账务 | wallets、ledger_entries | 一人一个钱包，余额非负，事件键唯一，按订单限制同类流水重复入账 |
| 彩种群聊 | game_room_members、demo_orders | 彩种与会员联合唯一。订单的 room_label 和 accepted_ms 仅由服务端写入，旧订单不补发 |
| 运营 | announcements、ad_images、chat_messages、audit_events | 公告关联作者，聊天关联彩种和可选期次，审计关联管理员 |
| 代理与会话 | agents、agent_invite_sequence、agent_members、auth_sessions | 会员仅有一个归属，三类身份会话互斥，按摘要查询 |
| 模拟消费 | demo_orders、demo_commissions | 会员请求与行号唯一，分成与订单一对一，联合外键核验会员与代理 |
| 会员服务 | member_api_calls、member_contacts、demo_chase_runs | 只读调用不存凭据，旧好友表仅保留历史结构，模拟追单按任务与期次唯一 |
| 采集日志 | lottery_fetch_logs | 保留最近 15 天，不保存地址、凭据或原始响应 |
| 开奖进程 | lottery_runtime | 每库一行，当前持锁连接发布，非历史表 |
| 迁移 | schema_versions | 每个版本只登记一次 |

games.hours_mode 为 reference（跟随）、custom（手动）或 pending（未配置）。hours_zone 指定当地时区，opens_local 与 closes_local 为分钟精度的本地时间，结束较早时跨日。日程更新只更新跟随模式，不更改彩种启停状态。

games.official_draw_url 为可空的公开查询链接（最长 2048 字符），与开奖采集来源分开。

初始写入版本、空的代理发码序列与五个默认关闭的彩种，不创建管理员或预置真实赔率。报表由订单聚合，不另存可变合计。快译属于录入来源，解析后按实际玩法写入明细。

服务端接入时，应在同一事务内锁定钱包并校验期次、会员、批次与订单归属。按状态条件更新订单，变更余额和流水并记录审计，失败整体回滚。批量扣款用批次事件键，退款与派奖用订单事件键。表约束不能替代这些事务校验。


- 版本 28 新增 manual_settlements 保存管理员发起的主单结算请求、处理状态和结果。先备份并完整执行统一脚本，再同步更新开奖服务、业务 API 和管理端。升级本身不提交结算请求，也不修改历史订单或余额。

- 版本 29 为 announcements 增加 category，原有公告默认 home（首页公告），ad 为广告。加列后可中断重试，原发布状态和正文不变。升级前备份公告表及版本记录。先切换业务 API 再启用管理端分类功能。旧 API 没有广告过滤能力，在所有旧 API 实例下线前不要发布广告。

- 版本 30 新增 ad_images，存储广告正文引用的 WebP 图片、上传管理员和时间。升级前备份公告及版本记录。原公告无需转换，图片表随数据库备份和恢复。
