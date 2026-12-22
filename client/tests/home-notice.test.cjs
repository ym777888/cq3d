const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");
const code = ts.transpileModule(fs.readFileSync("src/home-notice.ts", "utf8"), {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
  },
}).outputText;
function load(storage, now) {
  const api = {};
  new Function("exports", "localStorage", "navigator", "Date", code)(
    api,
    storage,
    {},
    { now },
  );
  return api;
}

test("未展示不计时，刷新共享记录，满 20 分钟才允许再次展示", () => {
  let value = null,
    now = 1700000000000,
    count = 0;
  const storage = {
    getItem: () => value,
    setItem: (_, v) => {
      value = v;
    },
  };
  const api = load(storage, () => now);
  api.showHomeNotice(() => false);
  assert.equal(value, null);
  const show = () => {
    count++;
    return true;
  };
  api.showHomeNotice(show);
  const first = String(now);
  assert.equal(value, first);
  const reload = load(storage, () => now);
  now += 1199999;
  reload.showHomeNotice(show);
  assert.equal(count, 1);
  assert.equal(value, first);
  now++;
  reload.showHomeNotice(show);
  assert.equal(count, 2);
  assert.equal(value, String(now));
});
test("无效记录和时钟回拨不阻塞展示，写入受限时仍限制当前会话频率", () => {
  const now = 1700000000000;
  for (const value of ["invalid", String(now + 5000)]) {
    assert.ok(load({ getItem: () => value }, () => now).noticeDue());
  }
  const api = load(
    {
      getItem() {
        throw Error();
      },
      setItem() {
        throw Error();
      },
    },
    () => now,
  );
  api.showHomeNotice(() => true);
  assert.equal(api.noticeDue(), false);
});
