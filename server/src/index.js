import "./startup-env.js";
import { fileURLToPath } from "node:url";
import { createHttpServer } from "./app.js";
import { database, rows } from "./core.js";
const pool = database();
const [schema] = await rows(
  pool,
  "SELECT MAX(version_no) version FROM schema_versions",
);
if (!schema.version || schema.version < 20) throw Error("请先完成数据库迁移");
// 只在本机源码开发服务加载测试依赖，发布目录不包含测试模块。
const fixture =
  process.env.NODE_ENV === "development" &&
  import.meta.url.endsWith("/src/index.js") &&
  ["localhost", "127.0.0.1", "::1"].includes(process.env.HOST || "127.0.0.1")
    ? (await import("../tests/room-fixture.js")).createRoomFixture(
        pool,
        Date.now,
        fileURLToPath(new URL("../room-tests.local", import.meta.url)),
      )
    : undefined;
createHttpServer(pool, undefined, Date.now, fixture).listen(
  Number(process.env.PORT || 3000),
  process.env.HOST || "127.0.0.1",
  () => console.log("CQ3D API ready"),
);
