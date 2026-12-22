import "./startup-env.js";
import { fork } from "node:child_process";
import { once } from "node:events";

/** 只管理固定的开奖入口。仅在工作进程完成主动重启并返回约定状态码后拉起新进程。 */
let worker,
  stopping = false;
for (const signal of ["SIGINT", "SIGTERM"])
  process.once(signal, () => {
    stopping = true;
    worker?.kill("SIGTERM");
  });
while (!stopping) {
  worker = fork(new URL("./lottery-worker.js", import.meta.url), [], {
    stdio: ["ignore", "inherit", "inherit", "ipc"],
  });
  const [code] = await once(worker, "exit");
  if (stopping) break;
  if (code !== 75) {
    process.exitCode = code ?? 1;
    break;
  }
}
