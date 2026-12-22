/** 管理员初始化工具。只读取标准输入的密码，不在命令行参数中传递。 */
import { database, hashPassword, loginName, rows } from "./core.js";
const pool = database();
try {
  let password = "";
  for await (const chunk of process.stdin) password += chunk;
  await rows(
    pool,
    "INSERT INTO operators(login,password_hash,role_code) VALUES(?,?,'admin')",
    [
      loginName(process.argv[2]),
      await hashPassword(password.replace(/\r?\n$/, "")),
    ],
  );
} catch {
  console.error("创建失败，请检查数据库和账号输入");
  process.exitCode = 1;
} finally {
  await pool.end();
}
