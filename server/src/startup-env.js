import { existsSync } from "node:fs";

// 直接运行发布包时，以进程工作目录为准。根目录启动器和显式指定的环境文件
// 各自独立，避免混入另一环境的数据库连接或接口密钥。
const explicit = process.execArgv.some(
  (arg) => /^--env-file(?:-if-exists)?(?:=|$)/.test(arg),
);
if (
  import.meta.url.endsWith("/dist/startup-env.js") &&
  !explicit &&
  existsSync(".env")
) {
  if (typeof process.loadEnvFile !== "function")
    throw new Error("加载 .env 需要 Node.js 20.12 或更高版本");
  // Node 保留外部已注入的变量。开奖工作进程从启动器继承同一份配置。
  process.loadEnvFile(".env");
}
