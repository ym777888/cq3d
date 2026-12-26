import { setTimeout as wait } from "node:timers/promises";
import { bindGames } from "./play-registry.js";
import { database, rows } from "./core.js";
import { startLottery } from "./lottery-runtime.js";

/** 独立开奖入口，无 HTTP 监听。运行中断线会重新连接并竞争锁，重复启动直接退出。 */
const pool = database();
let stopping = false,
  started = false;
for (const signal of ["SIGTERM", "SIGINT", "disconnect"])
  process.once(signal, () => {
    stopping = true;
  });
try {
  while (!stopping) {
    try {
      const [schema] = await rows(
        pool,
        "SELECT MAX(version_no) version FROM schema_versions",
      );
      if (!(schema.version >= 28)) throw Error("请先完成数据库迁移");
      await bindGames(pool);
      const worker = await startLottery(pool);
      started = true;
      console.log("CQ3D 开奖服务已启动");
      while (!stopping && !worker.stopped) await wait(500);
      await worker.close();
      if (worker.restart && !stopping) {
        process.exitCode = 75;
        break;
      }
    } catch (error) {
      const duplicate = error.message === "当前库已有开奖服务运行";
      if (!started || duplicate) {
        console.error(
          duplicate
            ? error.message
            : "开奖服务启动失败，请检查数据库及迁移版本",
        );
        process.exitCode = 1;
        break;
      }
      console.warn("开奖数据库暂不可用，5 秒后自动重试");
      await wait(5000);
    }
  }
} finally {
  await pool.end();
  if (process.connected) process.disconnect();
}
