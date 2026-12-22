/** 发布仅复制已通过语法检查的服务端源码。 */
import { cpSync, readdirSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
for (const file of readdirSync("src"))
  execFileSync(process.execPath, ["--check", "src/" + file]);
rmSync("dist", { recursive: true, force: true });
cpSync("src", "dist", { recursive: true });
