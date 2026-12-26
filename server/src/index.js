import "./startup-env.js";
import { fileURLToPath } from "node:url";
import { createRoomFixture } from "./room-fixture.js";
import { createHttpServer } from "./app.js";
import { bindGames } from "./play-registry.js";
import { database, rows } from "./core.js";
const pool = database();
const [schema] = await rows(
  pool,
  "SELECT MAX(version_no) version FROM schema_versions",
);
if (!schema.version || schema.version < 30) throw Error("请先完成数据库迁移");
await bindGames(pool);
// 两个环境各自保存开关，生产首次启动不会沿用开发机开启的测试房间。
const production = process.env.NODE_ENV === "production";
const localDev =
  process.env.NODE_ENV === "development" &&
  ["localhost", "127.0.0.1", "::1"].includes(process.env.HOST || "127.0.0.1");
const fixture =
  production || localDev
    ? createRoomFixture(
        pool,
        Date.now,
        fileURLToPath(
          new URL(
            production
              ? "../room-tests.production.local"
              : "../room-tests.local",
            import.meta.url,
          ),
        ),
      )
    : undefined;
createHttpServer(pool, undefined, Date.now, fixture).listen(
  Number(process.env.PORT || 3000),
  process.env.HOST || "127.0.0.1",
  () => console.log("CQ3D API ready"),
);
