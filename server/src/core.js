import { randomBytes, createHash, timingSafeEqual, scrypt } from "node:crypto";
import { promisify } from "node:util";
import mysql from "mysql2/promise";
/** 随机值只在发放时返回给调用方。 */
export const token = () => randomBytes(32).toString("hex");
/** 用不可逆摘要索引会话。 */
export const digest = (value) => createHash("sha256").update(value).digest();
/** HTTP 和聊天室共用会话判定，仅会员可使用浏览器会话，保留旧版明确到期时间。 */
export const activeSession =
  "(s.expires_at>UTC_TIMESTAMP() OR (s.member_id IS NOT NULL AND s.expires_at IS NULL))";

/** 开发与生产均使用环境指定的常规 MySQL，避免配置错误时静默连接另一套数据。 */
export function database() {
  const uri = process.env.DATABASE_URL;
  if (!uri || uri.includes("CHANGE_ME"))
    throw Error("请配置 MySQL 的 DATABASE_URL");
  let target;
  try {
    target = new URL(uri);
  } catch {
    throw Error("DATABASE_URL 格式错误");
  }
  if (
    target.protocol !== "mysql:" ||
    !target.hostname ||
    !target.username ||
    target.pathname !== "/cq3d" ||
    target.searchParams.has("socketPath")
  ) {
    throw Error("请使用 MySQL TCP 连接并指定 cq3d 数据库");
  }
  return mysql.createPool({
    uri,
    timezone: "Z",
    supportBigNumbers: true,
    bigNumberStrings: true,
    connectionLimit: 8,
  });
}
/** 业务错误只向外传递明确的安全提示。 */
export function check(valid, message, status = 400) {
  if (!valid) throw Object.assign(new Error(message), { http: status });
}
/** 在同一连接内执行写入，异常统一回滚。 */
export async function transaction(pool, run) {
  const c = await pool.getConnection();
  try {
    await c.beginTransaction();
    const result = await run(c);
    await c.commit();
    return result;
  } catch (error) {
    await c.rollback();
    throw error;
  } finally {
    c.release();
  }
}
/** 通过参数绑定执行 SQL，表名和列名仅允许服务内预定义常量。 */
export async function rows(c, sql, args = []) {
  return (await c.execute(sql, args))[0];
}
const derive = promisify(scrypt);
/** 每个账号使用独立随机盐，存储格式保留算法版本。 */
export async function hashPassword(password, salt = token()) {
  check(
    typeof password === "string" &&
      password.length >= 8 &&
      password.length <= 128,
    "密码长度为 8 至 128 位",
  );
  const key = await derive(password, salt, 64, {
    N: 32768,
    r: 8,
    p: 3,
    maxmem: 64 * 1024 * 1024,
  });
  return "s1:" + salt + ":" + key.toString("hex");
}
/** 缺失的账号也执行同等密码派生。 */
export async function validPassword(password, hash) {
  const derived = await hashPassword(password, hash?.split(":")[1]);
  return !!hash && timingSafeEqual(digest(derived), digest(hash));
}
/** 统一三个身份的账号字符集。 */
export function loginName(value) {
  check(
    typeof value === "string" && /^[a-zA-Z0-9_]{4,32}$/.test(value),
    "账号须为 4 至 32 位字母、数字或下划线",
  );
  return value;
}
