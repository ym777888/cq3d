import { tracePayment, paymentEvent, paymentError } from "./payment-log.js";
import { channels, saveChannel } from "./payments.js";
import { personalReport } from "./personal-report.js";
import { parameters, saveParameter } from "./parameters.js";
import {
  listFunds,
  receivePayment,
  requestFunds,
  reviewFunds,
} from "./funds.js";
import {
  uploadAdImage,
  publishedAdImage,
  previewAdImage,
} from "./ad-images.js";
import { saveGameRules } from "./game-rules.js";
import {
  pcBook,
  setPcRule,
  setRuleLimits,
  setRuleStatus,
  submitPcOrder,
} from "./pc-order.js";
import { editDrawApis, queryDraw } from "./draw-api.js";
import {
  lotteryStatus,
  requestRestart,
  requestSettlement,
} from "./lottery-admin.js";
import { gameMonitor } from "./monitor.js";
import { createServer } from "node:http";
import { createLiveRooms } from "./live.js";
import { room } from "./room.js";
import { grantAccess, readMember } from "./access.js";
import {
  profile,
  rewardPage,
  memberDraws,
  latestDraws,
  preferences,
  saveAvatar,
  changePassword,
  tasks,
  recover,
  recoveryCode,
} from "./member.js";
import { randomInt } from "node:crypto";
import express from "express";
import captcha from "svg-captcha";
import { parse } from "cookie";
import { rateLimit } from "express-rate-limit";
import {
  check,
  activeSession,
  hashPassword,
  validPassword,
  loginName,
  token,
  digest,
  rows,
  transaction,
} from "./core.js";
import {
  accountAgeSql,
  operations,
  configure,
  adjustBalance,
  setMemberRoundLimit,
} from "./operations.js";
import { account, report } from "./orders.js";

// 页面自动保活。这里只为已关闭、长期不再联系服务器的管理会话保留清理期限。
const operatorSeconds = 30 * 24 * 60 * 60;
/** 浏览器会话 Cookie 与标签页凭据缺一不可。旧版仅凭 Cookie 的会话不再授权。 */
function sessionDigest(role, value, page = "") {
  return digest(role === "operator" ? "admin-v3:" + value + ":" + page : value);
}
const identities = {
  member: ["members", "member_id", "state='active'"],
  agent: ["agents", "agent_id", "enabled=1"],
  operator: ["operators", "operator_id", "enabled=1 AND role_code='admin'"],
};
/** 校验分成百分比并转换成整数基点。 */
function basis(value) {
  check(
    Number.isInteger(value) && value >= 0 && value <= 10000,
    "分成比例应在 0% 至 100% 之间",
  );
  return value;
}
/** 必须在创建代理的事务中调用。锁定序列直到审计完成，创建失败时一并回滚。 */
async function nextInvite(c) {
  const [sequence] = await rows(
    c,
    "SELECT last_code FROM agent_invite_sequence WHERE singleton=1 FOR UPDATE",
  );
  const last = sequence.last_code;
  check(last !== 999999, "六位代理邀请码已用尽", 409);
  // randomInt 上界不包含在内，临近上限只从剩余合法步长中抽取。
  const code =
    last === null
      ? 100000
      : last + randomInt(1, Math.min(100, 999999 - last) + 1);
  await rows(
    c,
    "UPDATE agent_invite_sequence SET last_code=? WHERE singleton=1",
    [code],
  );
  return String(code);
}

/** 由已鉴权管理员开通代理或修改未来结算比例，审计不含凭据。 */
async function manage(pool, operator, op, b) {
  const rate = basis(b.rate);
  const hash = op === "create" ? await hashPassword(b.password) : null;
  return transaction(pool, async (c) => {
    let id = b.id;
    if (op === "create") {
      const result = await rows(
        c,
        "INSERT INTO agents(login,password_hash,invite_code,rate_bp) VALUES(?,?,?,?)",
        [loginName(b.login), hash, await nextInvite(c), rate],
      );
      id = result.insertId;
    } else {
      check(
        typeof id === "string" &&
          /^\d+$/.test(id) &&
          typeof b.enabled === "boolean",
        "无效参数",
      );
      const result = await rows(
        c,
        "UPDATE agents SET rate_bp=?,enabled=? WHERE id=?",
        [rate, b.enabled, id],
      );
      check(result.affectedRows, "代理不存在");
      if (!b.enabled)
        await rows(c, "DELETE FROM auth_sessions WHERE agent_id=?", [id]);
    }
    await rows(
      c,
      "INSERT INTO audit_events(operator_id,action_code,target_ref,changes) VALUES(?,?,?,?)",
      [
        operator,
        "agent." + op,
        "agent/" + id,
        JSON.stringify({ rate, enabled: b.enabled ?? true }),
      ],
    );
    return { ok: true };
  });
}
/** 单进程验证码仅保留两分钟，认证及会话查询均以角色和服务端记录为准。 */
export function createApp(
  pool,
  makeChallenge = () =>
    captcha.create({
      size: 4,
      charPreset: "0123456789",
      noise: 2,
      width: 114,
      height: 48,
      fontSize: 45,
      color: false,
    }),
  now = Date.now,
  fixture,
) {
  const live = createLiveRooms(pool, now, fixture);
  const app = express(),
    challenges = new Map();
  const production = process.env.NODE_ENV === "production";
  app.disable("x-powered-by");
  // 公开存活检查只验证 HTTP 服务，避开会话、数据库查询和反向代理缓存。
  app.get("/api/health", (_req, res) => {
    res.set("Cache-Control", "no-store").json({ ok: true });
  });
  app.get(
    "/api/readonly/:operation",
    rateLimit({ windowMs: 60000, limit: 120, message: { error: "请求过多" } }),
    async (req, res) => {
      res.set("Cache-Control", "no-store");
      res.json(await readMember(pool, req));
    },
  );
  // 图片标签无法携带页面凭据。会员只可从同源读取已发布广告中的图片，后台预览走独立的管理接口。
  app.get("/api/ad-images/:id.webp", async (req, res) => {
    const cookie = parse(req.headers.cookie || "").cq3d_member;
    check(cookie, "请重新登录", 401);
    const image = await publishedAdImage(pool, req.params.id, digest(cookie));
    res
      .set({
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "Cross-Origin-Resource-Policy": "same-origin",
      })
      .type("image/webp")
      .send(image);
  });
  // 大文本仅对持有有效管理员凭据的保存请求放宽解析上限，预留 JSON 转义空间。
  app.post(
    ["/api/saveParameter", "/api/uploadAdImage"],
    async (req, res, next) => {
      const page = req.get("x-cq3d-page");
      const cookie = parse(req.headers.cookie || "").cq3d_operator;
      check(page && cookie && req.get("x-cq3d") === "1", "请登录管理端", 403);
      const [admin] = await rows(
        pool,
        "SELECT 1 FROM auth_sessions s JOIN operators a ON a.id=s.operator_id WHERE s.digest=? AND s.expires_at>UTC_TIMESTAMP() AND a.enabled=1 AND a.role_code='admin'",
        [sessionDigest("operator", cookie, page)],
      );
      check(admin, "请重新登录", 401);
      next();
    },
    (req, res, next) =>
      express.json({
        limit: req.path === "/api/uploadAdImage" ? "7mb" : "25mb",
      })(req, res, next),
  );
  // 在解析表单前开始记录，格式错误和超限请求也能追踪。
  app.post(
    ["/api/requestFunds", "/api/pay/wutong/notify", "/api/pay/wutong/return"],
    tracePayment,
  );
  // 第三方表单没有站内会话头。页面回跳只负责导航，入账仅由验签通知触发。
  app.post(
    "/api/pay/wutong/notify",
    express.urlencoded({ extended: false, limit: "8kb", parameterLimit: 16 }),
    async (req, res) => {
      paymentEvent("异步通知", { fields: req.body }, req.body?.orderid);
      const outcome = await receivePayment(pool, req.body);
      paymentEvent(outcome === "duplicate" ? "重复通知" : "入账完成", {
        ack: "OK",
      });
      res.type("text").send("OK");
    },
  );
  // 回跳参数只记日志，格式错误也保持原来的导航行为，不能据此入账。
  const parseReturn = express.urlencoded({
    extended: false,
    limit: "8kb",
    parameterLimit: 16,
  });
  app.post("/api/pay/wutong/return", (req, res) => {
    parseReturn(req, res, (error) => {
      if (error) paymentError("回跳表单解析失败", error);
      paymentEvent(
        "页面回跳",
        { status: 303, fields: req.body },
        req.body?.orderid,
      );
      res.redirect(303, "/#/mobile/deposit?view=records");
    });
  });
  app.use(express.json({ limit: "1mb" }));
  app.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    check(
      req.get("x-cq3d") === "1" && req.is("application/json"),
      "请求格式错误",
      403,
    );
    next();
  });
  app.use(
    [
      "/api/captcha",
      "/api/login",
      "/api/register",
      "/api/setup",
      "/api/access",
    ],
    rateLimit({
      windowMs: 60000,
      limit: 45,
      message: { error: "请求过多，请稍后重试" },
    }),
  );
  app.use(
    ["/api/password", "/api/recover", "/api/recoveryCode"],
    rateLimit({
      windowMs: 60000,
      limit: 8,
      message: { error: "改密尝试过多，请稍后重试" },
    }),
  );
  app.post("/api/captcha", (req, res) => {
    for (const [key, v] of challenges)
      if (v.expires < Date.now()) challenges.delete(key);
    check(challenges.size < 3000, "请稍后刷新验证码", 429);
    const id = token(),
      { text, data } = makeChallenge();
    challenges.set(id, { text, expires: Date.now() + 120000 });
    res.json({
      id,
      image:
        "data:image/svg+xml;base64," + Buffer.from(data).toString("base64"),
    });
  });
  // 首次初始化仅允许开发机回环来源。生产管理员通过本机命令行创建。
  app.post("/api/setup", async (req, res) => {
    check(
      process.env.NODE_ENV === "development" &&
        ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(
          req.socket.remoteAddress,
        ) &&
        req.get("x-local-setup") === "allowed" &&
        /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(req.get("origin") || ""),
      "仅限开发机初始化",
      403,
    );
    const login = loginName(req.body.login),
      hash = await hashPassword(req.body.password);
    const result = await rows(
      pool,
      "INSERT INTO operators(id,login,password_hash,role_code) SELECT 1,?,?,'admin' WHERE NOT EXISTS(SELECT 1 FROM operators)",
      [login, hash],
    );
    check(result.affectedRows, "已初始化管理员");
    res.json({ ok: true });
  });
  app.post("/api/:op", async (req, res) => {
    const op = req.params.op,
      b = req.body,
      role = b.role;
    check(
      typeof role === "string" && Object.hasOwn(identities, role),
      "身份无效",
    );
    const [table, column, active] = identities[role];
    const cookie = "cq3d_" + role,
      current = parse(req.headers.cookie || "")[cookie] || "",
      page = req.get("x-cq3d-page") || "",
      prior = sessionDigest(role, current, page),
      seconds =
        role === "operator"
          ? operatorSeconds
          : role === "agent"
            ? 12 * 60 * 60
            : null;
    const options = {
      httpOnly: true,
      secure: production,
      sameSite: "strict",
      path: "/api",
    };
    if (op === "logout") {
      await rows(pool, "DELETE FROM auth_sessions WHERE digest=?", [prior]);
      live.revoke(prior);
      res.clearCookie(cookie, options).json({ ok: true });
      return;
    }
    if (op === "login" || op === "register" || op === "recover") {
      const challenge = challenges.get(b.challenge);
      challenges.delete(b.challenge);
      check(
        challenge &&
          challenge.expires >= Date.now() &&
          challenge.text === b.captcha,
        "验证码错误或已过期",
      );
      const login = loginName(b.login);
      if (op === "recover") {
        check(role === "member", "只允许会员恢复账号", 403);
        const result = await recover(pool, login, b);
        live.revoke(null, login);
        return res.json(result);
      }
      let id, verifiedHash;
      if (op === "register") {
        check(role === "member", "只允许会员注册", 403);
        const hash = await hashPassword(b.password);
        const invite = String(b.invite ?? "").trim();
        id = await transaction(pool, async (c) => {
          let agent;
          if (invite) {
            check(/^[1-9][0-9]{5}$/.test(invite), "邀请码无效或已停用");
            [agent] = await rows(
              c,
              "SELECT id FROM agents WHERE invite_code=? AND enabled=1 LOCK IN SHARE MODE",
              [invite],
            );
            check(agent, "邀请码无效或已停用");
          }
          const member = await rows(
            c,
            "INSERT INTO members(login,password_hash) VALUES(?,?)",
            [login, hash],
          );
          if (agent)
            await rows(
              c,
              "INSERT INTO agent_members(member_id,agent_id,bound_at) VALUES(?,?,UTC_TIMESTAMP())",
              [member.insertId, agent.id],
            );
          return member.insertId;
        });
      } else {
        const [user] = await rows(
          pool,
          `SELECT id,password_hash FROM ${table} WHERE login=? AND ${active}`,
          [login],
        );
        check(
          await validPassword(b.password, user?.password_hash),
          "账号、密码或身份不正确",
        );
        id = user.id;
        verifiedHash = user.password_hash;
      }
      // 同浏览器的其他已登录标签页继续使用原 Cookie，每次登录签发独立的页面凭据。
      const pageKey = role === "operator" ? token() : undefined;
      const value =
        pageKey && /^[a-f0-9]{64}$/.test(current) ? current : token();
      // 验密期间若发生重置，旧密码不得在注销全部会话之后重新建立会话。
      await transaction(pool, async (c) => {
        if (verifiedHash) {
          const [locked] = await rows(
            c,
            `SELECT password_hash FROM ${table} WHERE id=? AND ${active} LOCK IN SHARE MODE`,
            [id],
          );
          check(
            locked?.password_hash === verifiedHash,
            "账号已更新，请重新登录",
            409,
          );
        }
        await rows(
          c,
          "DELETE FROM auth_sessions WHERE digest=? OR expires_at<=UTC_TIMESTAMP()",
          [prior],
        );
        // 浏览器会话由 Cookie 生命周期控制。其他身份和旧会员会话沿用明确的失效时间。
        const expiry =
          seconds === null ? "NULL" : "UTC_TIMESTAMP()+INTERVAL ? SECOND";
        await rows(
          c,
          `INSERT INTO auth_sessions(digest,${column},expires_at) VALUES(?,?,${expiry})`,
          [
            sessionDigest(role, value, pageKey),
            id,
            ...(seconds === null ? [] : [seconds]),
          ],
        );
      });
      live.revoke(prior);
      res
        .cookie(
          cookie,
          value,
          role === "agent" ? { ...options, maxAge: seconds * 1000 } : options,
        )
        .json(
          pageKey
            ? { login, role, pageKey }
            : { login, role, remainingSeconds: seconds },
        );
      return;
    }
    const [user] = await rows(
      pool,
      `SELECT a.id,a.login,TIMESTAMPDIFF(SECOND,UTC_TIMESTAMP(),s.expires_at) remainingSeconds FROM auth_sessions s JOIN ${table} a ON a.id=s.${column} WHERE digest=? AND ${activeSession} AND ${active}`,
      [prior],
    );
    if (op === "session") {
      // 大厅只读共享运行快照，无需逐个进入房间或查询开奖历史。
      const games =
        user && role === "member"
          ? await rows(pool, "SELECT game,title FROM games WHERE enabled=1")
          : undefined;
      res.json({
        login: user?.login || "",
        platformName: (
          await rows(
            pool,
            "SELECT param_value AS name FROM global_parameters WHERE param_key='platform.name'",
          )
        )[0]?.name,
        enabledGames: games?.map((g) => g.title),
        drawTimes: games?.map(({ game, title }) => {
          const { draw, phase } = live.cycles.get(game);
          return { title, draw: draw ?? null, phase };
        }),
        now: games ? now() : undefined,
        remainingSeconds:
          role === "operator"
            ? undefined
            : user && user.remainingSeconds === null
              ? null
              : Number(user?.remainingSeconds || 0),
        setup:
          role === "operator" &&
          process.env.NODE_ENV === "development" &&
          !(await rows(pool, "SELECT id FROM operators LIMIT 1")).length,
      });
      return;
    }
    check(user, "请重新登录", 401);
    if (role === "operator") {
      // 不依赖鼠标或键盘操作。显式退出、禁用及过期会话不能被并发心跳恢复。
      if (op === "activity") {
        const renewal = await rows(
          pool,
          "UPDATE auth_sessions SET expires_at=UTC_TIMESTAMP()+INTERVAL ? SECOND WHERE digest=? AND operator_id=? AND expires_at>UTC_TIMESTAMP()",
          [seconds, prior, user.id],
        );
        check(renewal.affectedRows === 1, "请重新登录", 401);
        return res.json({ login: user.login });
      }
      // 生产使用已认证的管理会话；开发仍限定本机。状态轮询不延长会话。
      if (op === "rooms" || op === "roomTest") {
        check(
          fixture &&
            (production ||
              (process.env.NODE_ENV === "development" &&
                req.get("x-local-setup") === "allowed" &&
                ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(
                  req.socket.remoteAddress,
                ) &&
                /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(
                  req.get("origin") || "",
                ))),
          "房间测试服务未启用或来源不允许",
          403,
        );
        const games = await rows(
          pool,
          "SELECT game,title FROM games ORDER BY game",
        );
        if (op === "roomTest") {
          check(
            games.some((g) => g.game === b.game) &&
              typeof b.enabled === "boolean",
            "无效的房间或测试状态",
          );
          fixture.set(b.game, b.enabled);
        }
        return res.json({
          rooms: games.map((g) => {
            const { period, phase } = live.cycles.get(g.game);
            return { ...g, ...fixture.status(g.game), period, phase };
          }),
        });
      }
      if (op === "pcBook") return res.json(await pcBook(pool, true, b.game));
      if (op === "saveGameRules")
        return res.json(await saveGameRules(pool, user.id, b));
      if (op === "setRuleStatus")
        return res.json(await setRuleStatus(pool, user.id, b));
      if (op === "setRuleLimits")
        return res.json(await setRuleLimits(pool, user.id, b));
      if (op === "setPcRule")
        return res.json(await setPcRule(pool, user.id, b));
      if (op === "fundRequests")
        return res.json(await listFunds(pool, null, b));
      if (op === "paymentChannels")
        return res.json(await channels(pool, true, b.code));
      if (op === "savePaymentChannel")
        return res.json(await saveChannel(pool, user.id, b));
      if (op === "parameters") return res.json(await parameters(pool, b.key));
      if (op === "saveParameter")
        return res.json(await saveParameter(pool, user.id, b));
      if (op === "reviewFunds")
        return res.json(await reviewFunds(pool, user.id, b));
      if (op === "setMemberRoundLimit")
        return res.json(await setMemberRoundLimit(pool, user.id, b));
      if (op === "adjustBalance")
        return res.json(await adjustBalance(pool, user.id, b));
      if (op === "manualSettlement")
        return res.json(await requestSettlement(pool, now, user.id, b.orderId));
      if (op === "operations") return res.json(await operations(pool));
      if (op === "editDrawApis")
        return res.json(await editDrawApis(pool, b.game));
      if (op === "drawPreview") return res.json(await queryDraw(pool, b));
      if (op === "lotteryStatus")
        return res.json(await lotteryStatus(pool, now, b));
      if (op === "restartLottery")
        return res.json(await requestRestart(pool, now, user.id, b.instance));
      if (op === "monitor") return res.json(await gameMonitor(pool, live, now));
      if (op === "cycles") {
        await live.cycles.reload();
        return res.json({ cycles: live.cycles.list(), now: now() });
      }
      if (op === "uploadAdImage")
        return res.json(await uploadAdImage(pool, user.id, b.image));
      if (op === "previewAdImage")
        return res.json(await previewAdImage(pool, b.id));
      if (op === "configure") {
        const result = await configure(pool, user.id, b);
        if (b.section === "games") {
          await live.cycles.reload();
        }
        return res.json(result);
      }
      if (op === "agents") {
        const agents = await rows(
          pool,
          `SELECT a.id,a.login,a.invite_code code,a.rate_bp rate,a.enabled,
 ${accountAgeSql("a.created_at")} AS ageDays,
 (SELECT COUNT(*) FROM agent_members b WHERE b.agent_id=a.id) users FROM agents a ORDER BY a.id DESC`,
        );
        res.json({
          agents: agents.map((a) => ({ ...a, ageDays: Number(a.ageDays) })),
        });
        return;
      }
      if (["create", "update"].includes(op)) {
        res.json(await manage(pool, user.id, op, b));
        return;
      }
    }
    if (role === "agent" && op === "report") {
      res.json(await report(pool, user.id));
      return;
    }
    if (role === "member") {
      if (
        [
          "preferences",
          "avatar",
          "password",
          "room",

          "access",
          "recoveryCode",
        ].includes(op)
      ) {
        check(b.account === user.login, "登录账号已改变，请刷新页面", 409);
        if (op === "recoveryCode")
          return res.json(await recoveryCode(pool, user.id, b));
        if (op === "access")
          return res.json(await grantAccess(pool, user.id, b));

        if (op === "password") {
          const result = await changePassword(pool, user.id, b);
          live.revoke(null, user.login);
          return res.json(result);
        }
        if (op === "avatar")
          return res.json(await saveAvatar(pool, user, b.avatar));
        if (op === "preferences")
          return res.json(await preferences(pool, user.id, b));
        return res.json(await room(pool, user, b, now, live));
      }
      if (op === "paymentChannels") return res.json(await channels(pool));
      if (op === "requestFunds" || op === "fundRequests") {
        check(b.account === user.login, "登录账号已改变，请刷新页面", 409);
        return res.json(
          op === "requestFunds"
            ? await requestFunds(pool, user, b)
            : await listFunds(pool, user, b),
        );
      }
      if (op === "personalReport") {
        check(b.account === user.login, "登录账号已改变，请刷新页面", 409);
        return res.json(await personalReport(pool, user.id, b.range, now()));
      }
      if (op === "rewards") return res.json(await rewardPage(pool, b.page));
      if (op === "latestDraws") return res.json(await latestDraws(pool));
      if (op === "drawHistory")
        return res.json(await memberDraws(pool, b.game ?? "", b.limit));
      if (op === "account") {
        res.json({
          now: now(),
          tasks: await tasks(pool, user.id),
          ...(await profile(pool, user.id)),
          ...(await account(pool, user.id)),
          login: user.login,
        });
        return;
      }
      if (op === "pcBook") {
        const budget =
          b.withBudget === true
            ? { memberId: user.id, period: live.cycles.get(b.game)?.period }
            : undefined;
        return res.json(await pcBook(pool, false, b.game, budget));
      }
      if (op === "submit")
        return res.json(await submitPcOrder(pool, user, b, live, now));
      if (["cancel", "settle", "task"].includes(op))
        check(false, "当前操作未开放", 403);
    }
    check(false, "无访问权限", 403);
  });
  app.use((err, req, res, next) => {
    paymentError("请求失败", err);
    if (err.code === "ER_DUP_ENTRY")
      return res.status(409).json({ error: "账号已存在或请求重复" });
    if (!err.http) console.error("API request failed", err.code || err.name);
    res
      .status(err.http || err.status || 500)
      .json({ error: err.http ? err.message : "请求失败，请检查服务状态" });
  });
  app.locals.live = live;
  return app;
}

/** 开发、发布与集成测试共用同一个带升级处理的 HTTP 入口。 */
export function createHttpServer(...args) {
  const app = createApp(...args),
    server = createServer(app);
  app.locals.live.attach(server);
  return server;
}
