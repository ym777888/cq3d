const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");
/** 在纯模块层验证所有菜单都有独立且可重建的页面身份。 */
function load(name) {
  const module = { exports: {} };
  const code = ts.transpileModule(fs.readFileSync(name, "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
  new Function("require", "exports", "module", code)(
    require,
    module.exports,
    module,
  );
  return module.exports;
}
const { games, pcPlays, threePlays, profilePages, gamePath, profilePath } =
  load("src/catalog.ts");
test("五个彩种的全部玩法有55个互不重复的页面地址", () => {
  const paths = games.flatMap((g) =>
    (g.id === "pc28" ? pcPlays : threePlays).map((p) =>
      gamePath(g.name, p.name),
    ),
  );
  assert.equal(paths.length, 55);
  assert.equal(new Set(paths).size, 55);
  for (const path of paths) assert.match(path, /^\/game\/\w+\/\w+$/);
});
test("个人中心保留独立页签地址，移除退水限额入口", () => {
  const paths = profilePages.map((p) => profilePath(p.name));
  assert.equal(new Set(paths).size, 5);
  assert.ok(!paths.includes("/profile/rebate"));
  assert.ok(profilePages.every((p) => !/退水|限额/.test(p.name)));
  assert.equal(profilePath("退水设置"), "/profile/info");
  assert.ok(paths.includes("/profile/ledger"));
  assert.ok(paths.includes("/profile/password"));
});
test("无效彩种或玩法安全回到有效默认页面", () => {
  assert.equal(gamePath("无效", "无效"), "/game/pc28/main");
  assert.equal(gamePath("福彩3D", "无效"), "/game/fc3d/quick");
  assert.equal(profilePath("无效"), "/profile/info");
});
