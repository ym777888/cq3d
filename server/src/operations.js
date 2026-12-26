import { insertSscPrices } from "./cqssc-odds.js";
import { collectionConfig } from "./draw-plan.js";
import { randomBytes } from "node:crypto";
import { drawGameSql, sourceUrl } from "./draw-source.js";
import { richText } from "./rich-text.js";
import { ruleDescription } from "./game-rules.js";
import { historyStart } from "./draw-history.js";
import { apiSummary, sealApi } from "./draw-api.js";
import { rows, check, transaction } from "./core.js";
import { validateAmount } from "./parameters.js";
import { records } from "./orders.js";

/** 会员和代理共用北京时间自然日，注册当天为 0。列名仅使用服务端固定标识符。 */
export function accountAgeSql(column) {
  return `GREATEST(0, FLOOR((UNIX_TIMESTAMP()+28800)/86400) - FLOOR((UNIX_TIMESTAMP(${column})+28800)/86400))`;
}

// 管理端只开放当前 API 已支持的公告分类，防止旧服务把广告当成首页公告。
const noticeCategories = { home: "首页公告", ad: "广告" };

/** 后台数据只投影运营所需字段，排除凭据、旧聊天、历史试运行订单和追单。 */
export async function operations(pool) {
  // 未绑定的会员也要列出，代理停用不改变已有会员的归属。
  const members = await rows(
    pool,
    `SELECT m.login AS \`member\`,ag.login AS agentLogin,
 ${accountAgeSql("m.created_at")} AS ageDays,
 COALESCE(w.balance,0) balance,CAST(COALESCE(w.revision,0) AS CHAR) revision,m.rebate_percent rebate,m.round_limit roundLimit,
 IF(a.enabled AND a.expires_at>UTC_TIMESTAMP(),'开启','关闭') api,IF(m.state='active','正常','冻结') status
 FROM members m LEFT JOIN wallets w ON w.member_id=m.id LEFT JOIN api_grants a ON a.member_id=m.id
 LEFT JOIN agent_members am ON am.member_id=m.id LEFT JOIN agents ag ON ag.id=am.agent_id
 ORDER BY m.id DESC`,
  );
  const games = await rows(
    pool,
    `SELECT game id,title game,draw_config collection,close_seconds seconds,cycle_seconds cycleSeconds,official_draw_url officialDrawUrl,
 latest_draw_api latestDrawApi,dated_draw_api datedDrawApi,
 COALESCE(calculation_rules,'') calculationRules,COALESCE(betting_rules,'') bettingRules,
 hours_mode mode,hours_zone zone,TIME_FORMAT(opens_local,IF(SECOND(opens_local),'%H:%i:%s','%H:%i')) AS \`start\`,TIME_FORMAT(closes_local,IF(SECOND(closes_local),'%H:%i:%s','%H:%i')) AS \`end\`,IF(enabled,'启用','停用') status FROM games`,
  );
  const tasks = await rows(
    pool,
    `SELECT t.id,m.login AS \`member\`,g.title game,t.remaining,CASE t.state WHEN 'running' THEN '进行中' WHEN 'paused' THEN '已停押' ELSE '已完成' END status
 FROM chase_tasks t JOIN members m ON m.id=t.member_id JOIN games g ON g.game=t.game WHERE COALESCE(JSON_EXTRACT(t.selections,'$.demo'),false)=false`,
  );
  const rules = await rows(
    pool,
    "SELECT g.title game,r.play,r.option_key choice,r.odds,r.min_amount minimum,r.max_amount AS `limit`,IF(r.enabled,'启用','停用') status FROM play_rules r JOIN games g ON g.game=r.game",
  );
  const draws = await rows(
    pool,
    `SELECT g.title game,p.period,DATE_FORMAT(p.draw_at+INTERVAL 8 HOUR,'%Y-%m-%d') date,IF(p.state='drawn' AND r.published_at<=UTC_TIMESTAMP(3),r.digits,NULL) code,CASE WHEN p.state='void' THEN '已作废' WHEN p.state='open' THEN '已开盘' WHEN p.state='scheduled' THEN '准备中' WHEN p.state='drawn' AND r.published_at<=UTC_TIMESTAMP(3) THEN '已开奖' ELSE '待开奖' END status FROM periods p JOIN games g ON ${drawGameSql}=p.game AND (g.game<>'ca3d' OR p.site_generated=0) LEFT JOIN draw_results r ON r.game=p.game AND r.period=p.period WHERE COALESCE(r.published_at,p.draw_at)>=? ORDER BY p.draw_at DESC`,
    [new Date(historyStart(Date.now()))],
  );
  const notices = await rows(
    pool,
    `SELECT id,category,title,body,DATE_FORMAT(published_at+INTERVAL 8 HOUR,'%Y-%m-%d') date,IF(published_at IS NULL,'草稿','已发布') status FROM announcements ORDER BY id DESC`,
  );
  const logs = await rows(
    pool,
    `SELECT DATE_FORMAT(e.created_at+INTERVAL 8 HOUR,'%Y-%m-%d %H:%i:%s') time,o.login AS \`operator\`,e.action_code action,IF(e.action_code='调整余额',e.changes->>'$.member',e.target_ref) target,e.reason FROM audit_events e JOIN operators o ON o.id=e.operator_id ORDER BY e.id DESC`,
  );
  return {
    ...(await records(pool)),
    members: members.map((m) => ({
      ...m,
      ageDays: Number(m.ageDays),
      balance: Number(m.balance),
    })),
    games: games.map((g) => ({
      ...g,
      collection: g.collection ?? collectionConfig(),
      latestDrawApi: apiSummary(g.latestDrawApi),
      datedDrawApi: apiSummary(g.datedDrawApi),
      schedule: { mode: g.mode, zone: g.zone, start: g.start, end: g.end },
    })),
    tasks,
    rules,
    draws,
    notices,
    noticeCategories,
    logs,
    messages: [],
  };
}
/** 彩种和公告的持久化与操作审计共用事务。禁止通过通用编辑入口写入账务。 */
export async function configure(
  pool,
  operator,
  { section, row, reason, create = false },
) {
  check(row && ["games", "notices"].includes(section), "无效操作");
  check(
    typeof create === "boolean" && (!create || section === "games"),
    "无效的新增操作",
  );
  if (create) {
    check(
      !row.id &&
        typeof row.game === "string" &&
        row.game.trim() &&
        row.game.trim().length <= 48 &&
        !/[\r\n]/.test(row.game),
      "请填写彩种名称，最多 48 字",
    );
    const ssc = row.game.trim() === "重庆时时彩";
    check(
      ["custom", "pending"].includes(row.schedule?.mode) ||
        (ssc && row.schedule?.mode === "reference"),
      "新增彩种请选择自定义时段或待确认",
    );
    // 使用稳定的内部编码绑定接口密文，新增不能携带已有主键或直接启用。
    row = {
      ...row,
      ...(ssc && row.schedule.mode !== "custom"
        ? {
            schedule: {
              mode: "reference",
              zone: "Asia/Shanghai",
              start: "00:10",
              end: "23:50",
            },
            cycleSeconds: 1200,
          }
        : {}),
      id: ssc ? "cqssc" : "g" + randomBytes(7).toString("hex"),
      game: row.game.trim(),
      status: "停用",
    };
  }
  return transaction(pool, async (c) => {
    let target = row.id;
    if (section === "games") {
      const { mode, zone, start, end } = row.schedule || {},
        url = row.officialDrawUrl || null,
        pending = mode === "pending";
      check(
        ["pending", "custom", "reference"].includes(mode) &&
          ["启用", "停用"].includes(row.status) &&
          Number.isInteger(row.seconds) &&
          row.seconds >= 0 &&
          row.seconds <= 86400,
        "彩种配置无效",
      );
      check(
        Number.isInteger(row.cycleSeconds) &&
          row.cycleSeconds >= 10 &&
          row.cycleSeconds <= 86400 &&
          row.cycleSeconds > row.seconds + 4,
        "每期时长须为 10 至 86400 秒，且比提前封盘至少多 5 秒",
      );
      check(
        pending ||
          ([
            "Asia/Shanghai",
            "Asia/Taipei",
            "UTC",
            "America/Vancouver",
            "America/Los_Angeles",
          ].includes(zone) &&
            [start, end].every(
              (x) =>
                typeof x === "string" &&
                /^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(x),
            ) &&
            ((mode === "reference" && ["fc3d", "pl3"].includes(row.id)) ||
              start.padEnd(8, ":00") !== end.padEnd(8, ":00"))),
        "运营时段无效",
      );
      if (url) {
        check(
          typeof url === "string" && url.length <= 2048 && URL.canParse(url),
          "网址无效",
        );
        const u = new URL(url);
        check(
          ["http:", "https:"].includes(u.protocol) &&
            !u.username &&
            !u.password &&
            ![...u.searchParams.keys()].some(
              (k) => k.toLowerCase() === "token",
            ) &&
            u.hostname !== "api.byw.bet",
          "网址无效",
        );
      }
      // 旧版后台省略字段时保留原说明，显式传空字符串才清除。
      const descriptions = [row.calculationRules, row.bettingRules].map(
        ruleDescription,
      );
      const values = [
        row.status === "启用",
        row.seconds,
        row.cycleSeconds,
        url,
        mode,
        pending ? null : zone,
        pending ? null : start,
        pending ? null : end,
        ...descriptions,
        sealApi(row.id, "latest", row.latestDrawApi),
        sealApi(row.id, "date", row.datedDrawApi),
      ];
      if (create) {
        try {
          await rows(
            c,
            "INSERT INTO games(game,title,enabled,close_seconds,cycle_seconds,official_draw_url,hours_mode,hours_zone,opens_local,closes_local,calculation_rules,betting_rules,latest_draw_api,dated_draw_api) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            [row.id, row.game, ...values],
          );
        } catch (error) {
          if (error.code === "ER_DUP_ENTRY")
            check(false, "彩种名称已存在", 409);
          throw error;
        }
        // 新建时只填充参考价格，保持彩种和玩法停用，后续编辑不重新套价。
        if (row.id === "cqssc") await insertSscPrices(c, row.id);
      } else {
        const r = await rows(
          c,
          "UPDATE games SET enabled=?,close_seconds=?,cycle_seconds=?,official_draw_url=?,hours_mode=?,hours_zone=?,opens_local=?,closes_local=?,calculation_rules=COALESCE(?,calculation_rules),betting_rules=COALESCE(?,betting_rules),latest_draw_api=COALESCE(?,latest_draw_api),dated_draw_api=COALESCE(?,dated_draw_api) WHERE game=?",
          [...values, row.id],
        );
        check(r.affectedRows, "彩种不存在");
      }
      // 从本事务实际保存的地址识别协议编号，兼容旧管理端省略字段及隐藏的密文。
      const [saved] = await rows(
        c,
        "SELECT game,title,draw_config collection,latest_draw_api,dated_draw_api FROM games WHERE game=? FOR UPDATE",
        [row.id],
      );
      const five = saved.title === "重庆时时彩";
      const defaults = five
        ? {
            digits: 5,
            ...(mode === "reference"
              ? { numbering: "date3", breakStart: "03:10", breakEnd: "07:10" }
              : {}),
          }
        : {};
      const config = collectionConfig(
        row.collection ?? saved.collection ?? defaults,
        { ...row.schedule, cycleSeconds: row.cycleSeconds },
      );
      const raw = { ...saved, collection: null };
      const latest = sourceUrl(raw, "latest")?.searchParams.get("t");
      const dated = sourceUrl(raw, "date", "20000101")?.searchParams.get("t");
      check(
        !latest || !dated || latest === dated,
        "最新和日期查询的彩种编号不一致",
      );
      // 内置玩法绑定固定数据源，禁止将其他彩种的结果用于已有订单。
      const fixed = five ? "4" : saved.collection?.type;
      config.type = fixed || "";
      check(
        !fixed || !(latest || dated) || fixed === (latest || dated),
        "接口编号与彩种不符",
      );
      if (fixed)
        check(
          config.digits === (five ? 5 : saved.collection.digits),
          "内置玩法的号码位数不可修改",
        );
      await rows(c, "UPDATE games SET draw_config=? WHERE game=?", [
        JSON.stringify(config),
        row.id,
      ]);
      // 与配置原子提交，阻止旧调度快照在新配置下继续生效。
      await rows(
        c,
        "UPDATE lottery_runtime SET revision=revision+1 WHERE id=1",
      );
    } else {
      check(!row.id || ["草稿", "已发布"].includes(row.status), "公告状态无效");
      // 旧管理端未传分类时，新公告默认首页，更新保留数据库中的原分类。
      check(
        row.category === undefined ||
          (typeof row.category === "string" &&
            Object.hasOwn(noticeCategories, row.category)),
        "公告分类无效",
      );
      const images = row.category === "ad" ? new Set() : null;
      const body = richText(row.body, "公告正文", 16000, images);
      if (images?.size) {
        const ids = [...images];
        const found = await rows(
          c,
          "SELECT id FROM ad_images WHERE id IN (" +
            ids.map(() => "?").join(",") +
            ")",
          ids,
        );
        check(found.length === ids.length, "广告图片不存在，请重新上传");
      }
      check(
        typeof row.title === "string" &&
          row.title.trim() &&
          row.title.length <= 100 &&
          body.trim(),
        "公告内容无效",
      );
      if (!row.id) {
        const r = await rows(
          c,
          "INSERT INTO announcements(category,title,body,author_id) VALUES(?,?,?,?)",
          [row.category ?? "home", row.title, body, operator],
        );
        target = r.insertId;
      } else {
        const r = await rows(
          c,
          "UPDATE announcements SET category=COALESCE(?,category),title=?,body=?,published_at=IF(?,COALESCE(published_at,UTC_TIMESTAMP(3)),NULL) WHERE id=?",
          [
            row.category ?? null,
            row.title,
            body,
            row.status === "已发布",
            row.id,
          ],
        );
        check(r.affectedRows, "公告不存在");
      }
    }
    await rows(
      c,
      "INSERT INTO audit_events(operator_id,action_code,target_ref,reason) VALUES(?,?,?,?)",
      [
        operator,
        create ? "games.create" : section + ".save",
        section + "/" + target,
        String(reason || "").slice(0, 200),
      ],
    );
    return { ok: true };
  });
}

/** 锁定会员并核对原限额，避免旧表单覆盖其他管理员的调整。清空即恢复全局规则。 */
export async function setMemberRoundLimit(
  pool,
  operator,
  { member, previous, value },
) {
  check(
    typeof member === "string" && member.length > 0 && member.length <= 64,
    "会员账号无效",
  );
  check(typeof value === "string", "请输入每轮限注，留空沿用全局");
  const limit = value.trim();
  if (limit) validateAmount(limit);
  return transaction(pool, async (c) => {
    const [m] = await rows(
      c,
      "SELECT id,login,round_limit FROM members WHERE login=? FOR UPDATE",
      [member],
    );
    check(m && m.login === member, "会员不存在", 404);
    check(previous === m.round_limit, "会员限注已变更，请刷新后重试", 409);
    await rows(c, "UPDATE members SET round_limit=? WHERE id=?", [
      limit || null,
      m.id,
    ]);
    await rows(
      c,
      "INSERT INTO audit_events(operator_id,action_code,target_ref,changes) VALUES(?,'修改会员每轮限注',?,?)",
      [
        operator,
        "members/" + m.id,
        JSON.stringify({ previous, roundLimit: limit || null }),
      ],
    );
    return { ok: true };
  });
}

/** 管理员按有符号整数增减余额。锁定会员后再初始化钱包，避免首次调账并发创建。 */
export async function adjustBalance(
  pool,
  operator,
  { member, revision, delta, reason },
) {
  check(
    typeof member === "string" && /^[a-zA-Z0-9_]{4,32}$/.test(member),
    "会员账号无效",
  );
  check(
    typeof delta === "string" && /^[+-]?[1-9]\d{0,12}$/.test(delta),
    "增减金额须为非零整数，最多 13 位",
  );
  check(
    typeof reason === "string" && reason.trim() && reason.length <= 200,
    "请填写调账原因，最多 200 字",
  );
  return transaction(pool, async (c) => {
    const [user] = await rows(
      c,
      "SELECT id,login FROM members WHERE login=? FOR UPDATE",
      [member],
    );
    check(user && user.login === member, "会员不存在", 404);
    await rows(
      c,
      "INSERT INTO wallets(member_id) VALUES(?) ON DUPLICATE KEY UPDATE revision=revision",
      [user.id],
    );
    // 使用 MySQL 定点加法保留原余额中的分，版本号同时防止重复提交和余额恢复原值后的旧请求。
    const [w] = await rows(
      c,
      "SELECT balance,revision,balance+CAST(? AS DECIMAL(18,2)) AS new_balance FROM wallets WHERE member_id=? FOR UPDATE",
      [delta, user.id],
    );
    check(String(w.revision) === revision, "余额已变动，请刷新后重新操作", 409);
    const balance = w.new_balance;
    check(!balance.startsWith("-"), "可用余额不足");
    check(balance.split(".")[0].length <= 16, "余额超出范围");
    const key = "adjust:" + user.id + ":" + revision;
    await rows(
      c,
      "UPDATE wallets SET balance=?, revision=revision+1 WHERE member_id=?",
      [balance, user.id],
    );
    await rows(
      c,
      "INSERT INTO ledger_entries(member_id,event_key,kind,delta,balance_after) VALUES(?,?,'adjustment',?,?)",
      [user.id, key, delta, balance],
    );
    await rows(
      c,
      "INSERT INTO audit_events(operator_id,action_code,target_ref,reason,changes) VALUES(?,'调整余额',?,?,?)",
      [
        operator,
        key,
        reason.trim(),
        JSON.stringify({
          member,
          before: w.balance,
          delta,
          after: balance,
        }),
      ],
    );
    return { ok: true };
  });
}
