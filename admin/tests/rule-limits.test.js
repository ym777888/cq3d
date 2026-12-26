import test from "node:test";
import { ElMessage } from "element-plus";
import assert from "node:assert/strict";
import { createServer } from "vite";
import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";

/** 通过真实组件确认范围、数量及单边修改的请求体，不访问运营库。 */
test("批量单注限额默认跟随彩种筛选，可切换全部且不携带单项赔率或状态", async (t) => {
  const server = await createServer({
    server: { middlewareMode: true, hmr: false, ws: false },
    appType: "custom",
  });
  t.after(() => server.close());
  const { default: Editor } = await server.ssrLoadModule(
    "/src/PcRuleEditor.vue",
  );
  t.mock.method(ElMessage, "success", () => {});
  const requests = [];
  globalThis.sessionStorage = { getItem: () => null };
  globalThis.fetch = async (url, init) => {
    requests.push([url, JSON.parse(init.body)]);
    return Response.json({ count: 3 });
  };
  let vm;
  const app = createSSRApp(
    {
      ...Editor,
      setup(props, ctx) {
        vm = Editor.setup(props, ctx);
        vm.openLimits();
        return vm;
      },
    },
    {
      filterGame: "福彩3D",
      games: [
        { game: "福彩3D", id: "fc3d" },
        { game: "加拿大PC28", id: "pc28" },
      ],
      rules: [
        { game: "福彩3D", status: "启用" },
        { game: "加拿大PC28", status: "停用" },
        { game: "福彩3D", status: "停用" },
      ],
    },
  );
  for (const name of [
    "el-button",
    "el-dialog",
    "el-form",
    "el-form-item",
    "el-select",
    "el-option",
    "el-input-number",
    "el-radio-group",
    "el-radio-button",
  ])
    app.component(name, {
      setup(_, ctx) {
        return () => h("div", ctx.slots.default?.());
      },
    });
  const html = await renderToString(app);
  assert.match(html, /批量开启玩法/);
  assert.match(html, /批量关闭玩法/);
  assert.equal(vm.affected.value, 2);
  assert.equal(vm.draft.value.game, "fc3d");
  vm.changeGame("all");
  assert.equal(vm.affected.value, 3);
  vm.draft.value.maximum = 150;
  await vm.save();
  vm.openBulk("status", true);
  assert.equal(vm.draft.value.game, "fc3d");
  assert.equal(vm.affected.value, 1);
  vm.changeGame("all");
  assert.equal(vm.affected.value, 2);
  await vm.save();
  vm.openBulk("status", false);
  assert.equal(vm.affected.value, 1);
  await vm.save();
  vm.openBulk("status", false);
  vm.changeGame("pc28");
  assert.equal(vm.affected.value, 0);
  await vm.save();
  assert.deepEqual(requests, [
    ["/api/setRuleLimits", { game: "all", maximum: 150, role: "operator" }],
    [
      "/api/setRuleStatus",
      { game: "all", enabled: true, expectedCount: 2, role: "operator" },
    ],
    [
      "/api/setRuleStatus",
      { game: "fc3d", enabled: false, expectedCount: 1, role: "operator" },
    ],
  ]);
});
