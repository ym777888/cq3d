import { playsFor } from "./play-registry.js";
import { drawGameSql } from "./draw-source.js";
import { branding } from "./parameters.js";
import { historyStart } from "./draw-history.js";
import { avatarIndex } from "./room.js";
import {
  digest,
  token,
  check,
  rows,
  transaction,
  validPassword,
  hashPassword,
} from "./core.js";

/** 奖励弹窗按页读取已发布广告，不把整批富文本附在每次会员同步中。 */
export async function rewardPage(pool, page = 1) {
  check(Number.isSafeInteger(page) && page > 0, "奖励页码无效");
  const filter =
    " FROM announcements WHERE category='ad' AND published_at<=UTC_TIMESTAMP(3)";
  return transaction(pool, async (c) => {
    const [count] = await rows(c, "SELECT COUNT(*) total" + filter);
    const total = Number(count.total);
    if (!total) return { page: 1, total, item: null };
    // 翻页时若末页已被撤回，退回仍可展示的最后一条。
    const current = Math.min(page, total);
    const [item] = await rows(
      c,
      "SELECT id,title,body" +
        filter +
        " ORDER BY published_at DESC,id DESC LIMIT 1 OFFSET ?",
      [String(current - 1)],
    );
    return { page: current, total, item };
  });
}

/** 仅返回当前会员的设置及已发布公告，不把密码摘要或其他会员资料带入快照。 */
export async function profile(pool, id) {
  const [member] = await rows(
    pool,
    `SELECT preferences,DATE_FORMAT(created_at,'%Y-%m-%d') joined FROM members WHERE id=?`,
    [id],
  );
  // 广告仅在会员打开奖励时读取，首页公告和手动公告列表共用下列查询。
  const notices = await rows(
    pool,
    `SELECT id,title,body,DATE_FORMAT(published_at+INTERVAL 8 HOUR,'%Y-%m-%d %H:%i') published FROM announcements WHERE category='home' AND published_at<=UTC_TIMESTAMP(3) ORDER BY published_at DESC,id DESC LIMIT 100`,
  );
  const games = await rows(
    pool,
    `SELECT game id,title,hours_mode mode,enabled,official_draw_url url,COALESCE(calculation_rules,'') calculationRules,COALESCE(betting_rules,'') bettingRules,hours_zone zone,TIME_FORMAT(opens_local,IF(SECOND(opens_local),'%H:%i:%s','%H:%i')) opens,TIME_FORMAT(closes_local,IF(SECOND(closes_local),'%H:%i:%s','%H:%i')) closes FROM games ORDER BY game`,
  );
  const avatar = avatarIndex(id, member.preferences?.avatar);
  if (member.preferences) delete member.preferences.avatar;
  const rules = await rows(
    pool,
    "SELECT g.title game,r.play,r.option_key choice,r.odds FROM play_rules r JOIN games g ON g.game=r.game WHERE r.enabled=1 AND g.enabled=1",
  );
  const draws = await memberDraws(pool);
  return {
    ...member,
    branding: await branding(pool),
    avatar,
    notices,
    games,
    draws,
    rules,
  };
}

/** 仅接受贴图编号，独立更新 JSON 路径，避免覆盖其他设置。 */
export async function saveAvatar(pool, user, avatar) {
  check(Number.isInteger(avatar) && avatar >= 0 && avatar < 48, "头像编号无效");
  await rows(
    pool,
    "UPDATE members SET preferences=JSON_SET(COALESCE(preferences,JSON_OBJECT()),'$.avatar',CAST(? AS UNSIGNED)) WHERE id=?",
    [avatar, user.id],
  );
  return { avatar };
}

/** 按账号校验并保存偏好。展示用退水不能改变服务端结算及代理费率。 */
export async function preferences(pool, id, b) {
  const { presets, rebates, rebate } = b;
  let gameOrder = b.gameOrder;
  // 会员排序只校验已有客户端入口的彩种。新增后台记录不能导致旧客户端无法保存偏好。
  const games = (await rows(pool, "SELECT game,title FROM games"))
    .filter((g) => playsFor(g.game))
    .map((g) => g.title);
  // 兼容升级前客户端提交的五个房间排序。
  if (
    Array.isArray(gameOrder) &&
    games.includes("重庆时时彩") &&
    !gameOrder.includes("重庆时时彩")
  )
    gameOrder = [...gameOrder, "重庆时时彩"];
  check(
    Array.isArray(gameOrder) &&
      gameOrder.length === games.length &&
      games.every((name) => gameOrder.includes(name)),
    "彩种排序无效",
  );
  check(
    Array.isArray(presets) &&
      presets.length > 0 &&
      presets.length <= 10 &&
      presets.every(
        (v) =>
          Number.isFinite(v) &&
          v >= 1 &&
          v <= 100000 &&
          Math.round(v * 100) / 100 === v,
      ),
    "快捷金额无效",
  );
  const valid = (v) => Number.isFinite(v) && v >= 0 && v <= 10;
  check(
    valid(rebate) &&
      rebates &&
      typeof rebates === "object" &&
      !Array.isArray(rebates) &&
      Object.keys(rebates).length <= 300 &&
      Object.entries(rebates).every(
        ([k, v]) =>
          k.length <= 64 &&
          games.some((g) => k.startsWith(g + ":")) &&
          valid(v),
      ),
    "退水配置无效",
  );
  await rows(
    pool,
    "UPDATE members SET preferences=JSON_MERGE_PATCH(JSON_REMOVE(COALESCE(preferences,JSON_OBJECT()),'$.rebates'),CAST(? AS JSON)) WHERE id=?",
    [JSON.stringify({ gameOrder, presets, rebates, rebate }), id],
  );
  return { saved: true };
}

/** 校验旧密码并使用条件更新防止并发覆盖，改密时注销所有会员会话。 */
export async function changePassword(pool, id, b) {
  const [user] = await rows(
    pool,
    "SELECT password_hash FROM members WHERE id=?",
    [id],
  );
  check(await validPassword(b.old, user.password_hash), "原密码错误");
  check(b.password !== b.old, "新密码不能与原密码相同");
  const hash = await hashPassword(b.password);
  await transaction(pool, async (c) => {
    const r = await rows(
      c,
      "UPDATE members SET password_hash=?,recovery_digest=NULL WHERE id=? AND BINARY password_hash=?",
      [hash, id, user.password_hash],
    );
    check(r.affectedRows === 1, "账号已变更，请重新登录", 409);
    await revoke(c, id);
  });
  return { changed: true };
}

/** 仅返回当前会员的正式追单。 */
export async function tasks(pool, id) {
  const list = await rows(
    pool,
    `SELECT t.id,g.title game,t.selections,t.remaining periods,t.state
 FROM chase_tasks t JOIN games g ON t.game=g.game WHERE t.member_id=? AND COALESCE(JSON_EXTRACT(t.selections,'$.demo'),false)=false ORDER BY t.id DESC`,
    [id],
  );
  return list.map(({ selections, state, ...t }) => ({
    ...t,
    tag: selections?.tag || "",
    multiple: selections?.multiple || 1,
    items: selections?.items || [],
    status: { running: "进行中", paused: "已停押", finished: "已完成" }[state],
  }));
}

/** 本人再次验证密码后签发离线备用码。仅返回一次，数据库不留明文。 */
export async function recoveryCode(pool, id, b) {
  const [m] = await rows(pool, "SELECT password_hash FROM members WHERE id=?", [
    id,
  ]);
  check(await validPassword(b.password, m.password_hash), "当前密码错误");
  const code = token();
  const r = await rows(
    pool,
    "UPDATE members SET recovery_digest=? WHERE id=? AND BINARY password_hash=?",
    [digest(code), id, m.password_hash],
  );
  check(r.affectedRows, "请重新登录", 401);
  return { code };
}

/** 先消费验证码，再由此方法在同一事务内核销恢复码并终止全部旧访问权限。 */
export async function recover(pool, login, b) {
  check(
    typeof b.code === "string" && /^[0-9a-f]{64}$/.test(b.code),
    "账号或恢复码无效",
  );
  const hash = await hashPassword(b.password);
  await transaction(pool, async (c) => {
    const [m] = await rows(
      c,
      "SELECT id FROM members WHERE login=? AND recovery_digest=? AND state='active' FOR UPDATE",
      [login, digest(b.code)],
    );
    check(m, "账号或恢复码无效");
    await rows(
      c,
      "UPDATE members SET password_hash=?,recovery_digest=NULL WHERE id=?",
      [hash, m.id],
    );
    await revoke(c, m.id);
  });
  return { changed: true };
}

/** 口令变更同时撤销会话与只读授权。 */
async function revoke(c, id) {
  await rows(c, "DELETE FROM api_grants WHERE member_id=?", [id]);
  await rows(c, "DELETE FROM auth_sessions WHERE member_id=?", [id]);
}

/** 在十五个北京时间自然日内读取账户快照、单彩种完整历史或移动端最近 50 期。 */
export async function memberDraws(pool, game = null, limit = undefined) {
  check(limit === undefined || limit === 50, "开奖条数无效");
  const limitSql =
    game === null ? "LIMIT 2500" : limit === 50 ? "LIMIT 50" : "";
  if (game !== null)
    check(
      typeof game === "string" && game.length > 0 && game.length <= 64,
      "彩种无效",
    );
  const since = new Date(historyStart(Date.now()));
  return rows(
    pool,
    `SELECT g.title game,r.period,r.digits,DATE_FORMAT(r.published_at+INTERVAL 8 HOUR,'%Y/%m/%d %H:%i:%s') time
 FROM draw_results r JOIN periods p ON p.game=r.game AND p.period=r.period JOIN games g ON ${drawGameSql}=r.game
 WHERE p.state='drawn' AND r.published_at>=? AND r.published_at<=UTC_TIMESTAMP(3)
 ${game === null ? "" : "AND g.title=?"} ORDER BY r.published_at DESC,r.period DESC ${limitSql}`,
    game === null ? [since] : [since, game],
  );
}

const latestByPool = new WeakMap();
/** 开奖首页按彩种独立取最新已发布的一期。短时合并查询，避免高频彩种挤出每日开奖数据。 */
export async function latestDraws(pool) {
  const now = Date.now(),
    since = historyStart(now);
  const hit = latestByPool.get(pool);
  if (hit && hit.since === since && hit.until > now) return hit.query;
  const query = rows(
    pool,
    `SELECT g.title game,r.period,r.digits,
    DATE_FORMAT(r.published_at+INTERVAL 8 HOUR,'%Y/%m/%d %H:%i:%s') time
    FROM games g JOIN draw_results r ON r.game=${drawGameSql} AND r.period=(
      SELECT d.period FROM draw_results d JOIN periods p ON p.game=d.game AND p.period=d.period
      WHERE d.game=${drawGameSql} AND p.state='drawn' AND d.published_at>=? AND d.published_at<=UTC_TIMESTAMP(3)
      ORDER BY d.published_at DESC,d.period DESC LIMIT 1
    )`,
    [new Date(since)],
  );
  latestByPool.set(pool, { since, until: now + 3000, query });
  try {
    return await query;
  } catch (error) {
    if (latestByPool.get(pool)?.query === query) latestByPool.delete(pool);
    throw error;
  }
}
