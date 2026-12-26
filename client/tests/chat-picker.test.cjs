const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createSSRApp } = require("vue");
const { renderToString } = require("@vue/server-renderer");

/** 测试只加载 SSR 模块，避免浏览器依赖扫描尚未结束时关闭 Vite。 */
async function renderServer(t) {
  const { createServer } = await import("vite");
  const server = await createServer({
    server: { middlewareMode: true, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true, include: [] },
    appType: "custom",
  });
  t.after(() => server.close());
  return server;
}

/** 直接运行页面组件的选号与确认逻辑。所有请求在内存拦截，不访问业务服务。 */
test("聊天分组多选、重置、限额、确认及重试", async (t) => {
  const server = await renderServer(t);
  const { default: Orders } = await server.ssrLoadModule(
    "/src/components/PcOrders.vue",
  );
  const { store } = await server.ssrLoadModule("/src/store.ts");
  store.balance = 500;
  const rates = [
    ["第一球", "9", "8.0000"],
    ["3连", "顺子", "13.0000"],
  ].map(([play, choice, odds]) => ({
    label: play + " " + choice,
    play,
    choice,
    odds,
    minimum: "1.00",
    maximum: "100.00",
  }));
  const requests = [];
  global.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    requests.push({ url, body });
    if (url === "/api/pcBook")
      return Response.json({ rates, balance: 301.03, remainingCents: 19999 });
    throw Error("断线");
  };
  let vm;
  const wrapper = {
    ...Orders,
    setup(props, ctx) {
      vm = Orders.setup(props, ctx);
      vm.togglePicker(true);
      return vm;
    },
  };
  await renderToString(
    createSSRApp(wrapper, {
      game: "福彩3D",
      board: false,
      period: "2026001",
      open: true,
    }),
  );
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(requests[0].body.game, "fc3d");
  assert.equal(requests[0].body.withBudget, true);
  assert.equal(vm.amount.value, "100");
  vm.adjust("+");
  assert.equal(vm.amount.value, "200");
  vm.adjust("-");
  assert.equal(vm.amount.value, "100");
  vm.adjust("一半");
  assert.match(vm.error.value, /先选择/);
  vm.pick("第一球 9");
  vm.pick("第一球 9");
  assert.equal(vm.selected.value.length, 0);
  vm.pick("3连 顺子");
  vm.clear();
  assert.equal(vm.selected.value.length, 0);
  vm.pick("第一球 9");
  vm.pick("3连 顺子");
  assert.match(vm.roundWarning.value, /已达到每轮最大限注.*199.99/);
  vm.prepare();
  assert.equal(vm.review.value, null);
  vm.pick("3连 顺子");
  assert.equal(vm.roundWarning.value, "");
  vm.remainingCents.value = 10000;
  assert.equal(vm.roundWarning.value, "");
  vm.amount.value = "100.01";
  assert.match(vm.roundWarning.value, /已达到每轮最大限注/);
  vm.amount.value = "100001";
  assert.match(vm.roundWarning.value, /已达到每轮最大限注/);
  vm.amount.value = "100";
  vm.remainingCents.value = 0;
  assert.match(vm.roundWarning.value, /已达到每轮最大限注/);
  vm.remainingCents.value = 19999;
  vm.pick("3连 顺子");
  vm.rates.value[0].minimum = "2.50";
  vm.rates.value[0].maximum = "150.00";
  vm.adjust("最大");
  assert.equal(vm.amount.value, "100");
  vm.adjust("最小");
  assert.equal(vm.amount.value, "2.5");
  vm.adjust("一半");
  assert.equal(vm.amount.value, "75.25");
  vm.adjust("梭哈");
  assert.equal(vm.amount.value, "99.99");
  vm.remainingCents.value = null;
  vm.adjust("梭哈");
  assert.equal(vm.amount.value, "100");
  store.balance = 5;
  vm.adjust("一半");
  assert.match(vm.error.value, /不足/);
  assert.equal(vm.amount.value, "100");
  store.balance = 500;
  vm.amount.value = "101";
  vm.prepare();
  assert.match(vm.error.value, /限额/);
  vm.amount.value = "12.50";
  vm.prepare();
  assert.equal(vm.total.value, 2500);
  assert.equal(requests.length, 1);
  await vm.submit();
  await vm.submit();
  assert.equal(requests[1].url, "/api/submit");
  assert.deepEqual(requests[1].body, requests[2].body);
  assert.equal(requests[1].body.source, "chat");
  assert.equal(requests[1].body.game, "fc3d");
  assert.deepEqual(
    requests[1].body.items.map((x) => x.cents),
    [1250, 1250],
  );
  const { default: Picker } = await server.ssrLoadModule(
    "/src/components/ChatPicker.vue",
  );
  const html = await renderToString(
    createSSRApp(Picker, {
      game: "福彩3D",
      rates,
      group: "3连",
      selected: ["3连 顺子"],
      amount: "100",
      open: true,
      loading: false,
      error: "",
    }),
  );
  for (const title of [
    "减少100元",
    "增加100元",
    "最大",
    "最小",
    "一半",
    "梭哈",
    "100.00",
  ])
    assert(html.includes(title), title);
  assert.doesNotMatch(html, /<button[^>]*disabled[^>]*>\s*下注/);
  const blocked = await renderToString(
    createSSRApp(Picker, {
      game: "福彩3D",
      rates,
      group: "3连",
      selected: ["3连 顺子"],
      amount: "100",
      open: true,
      loading: false,
      error: "",
      roundWarning: "已达到每轮最大限注",
    }),
  );
  assert.match(blocked, /已达到每轮最大限注/);
  assert.match(blocked, /<button[^>]*disabled[^>]*>\s*下注/);
  assert.match(html, /3连 顺子 赔率 13/);
  assert.match(html, /第一球/);
  assert.doesNotMatch(html, /第一球 9 赔率/);
});

/** 同一规则组件在房间内锁定当前彩种，避免误选列表中第一项。 */
test("规则弹窗仅显示当前房间的计算和投注规则", async (t) => {
  const server = await renderServer(t);
  const { default: RoomRules } = await server.ssrLoadModule(
    "/src/components/RoomRules.vue",
  );
  const { store } = await server.ssrLoadModule("/src/store.ts");
  store.games = [
    { title: "加拿大PC28", enabled: 1, calculationRules: "其他彩种" },
    {
      title: "福彩3D",
      enabled: 1,
      calculationRules: "三球计算说明",
      bettingRules: "三球投注说明",
    },
  ];
  const wrapper = {
    ...RoomRules,
    setup(props, ctx) {
      const vm = RoomRules.setup(props, ctx);
      vm.open();
      return vm;
    },
  };
  const context = {};
  await renderToString(createSSRApp(wrapper, { game: "福彩3D" }), context);
  const html = context.teleports.body;
  assert.match(html, /福彩3D · 游戏规则/);
  assert.match(html, /三球计算说明/);
  assert.match(html, /三球投注说明/);
  assert.match(html, /关闭规则/);
  assert.doesNotMatch(html, /其他彩种|选择游戏/);
});

test("六个彩种独立渲染选号页，五球展示停用报价，PC28 按球位分组", async (t) => {
  const server = await renderServer(t);
  const { default: Picker } = await server.ssrLoadModule(
    "/src/components/ChatPicker.vue",
  );
  const catalog = [
    { play: "第五球", choice: "8", label: "第五球 8", displayOdds: "9.8800" },
    { play: "梭哈", choice: "顺子", label: "梭哈 顺子" },
    ...Object.entries({
      豹子: 80,
      顺子: 14,
      对子: 3,
      半顺: 2.5,
      杂六: 2.5,
    }).map(([choice, value]) => ({
      play: "中三",
      choice,
      label: "中三 " + choice,
      displayOdds: value.toFixed(4),
    })),
    ...[
      "第一球",
      "第二球",
      "第三球",
      "第四球",
      "前三",
      "后三",
      "总和/龙虎",
      "斗牛",
    ].map((play) => ({ play, choice: "测试", label: play + " 测试" })),
    { play: "斗牛", choice: "没牛", label: "斗牛 没牛" },
    { play: "总和/龙虎", choice: "龙", label: "总和/龙虎 龙" },
    { play: "总和/龙虎", choice: "虎", label: "总和/龙虎 虎" },
  ];
  const { store } = await server.ssrLoadModule("/src/store.ts");
  store.draws = [
    { game: "重庆时时彩", period: "20261226001", digits: "01234" },
  ];
  const render = (game, group, rates) =>
    renderToString(
      createSSRApp(Picker, {
        game,
        group,
        rates,
        catalog,
        amount: "100",
        open: true,
        selected: [],
        loading: false,
        error: "",
      }),
    );
  const five = await render("重庆时时彩", "第五球", [
    { ...catalog[0], odds: "3.0000" },
  ]);
  assert.match(five, /第五球 8 赔率 3/);
  assert.doesNotMatch(five, /第五球 8 赔率 3[^>]*disabled/);
  const paused = await render("重庆时时彩", "第五球", []);
  assert.match(paused, /第五球 8 赔率 9\.88[^>]*disabled/);
  assert.match(paused, /下注前|暂无已开放玩法/);
  assert.match(five, /梭哈/);
  assert.match(five, /<dialog[^>]*aria-label="聊天下注"/);
  assert.match(five, /aria-label="关闭"/);
  assert.match(five, /单注金额[\s\S]*下注[\s\S]*重置/);
  assert.doesNotMatch(
    five,
    /投注剩余时间|20261226001期|近期开奖|返回聊天|ssc-header/,
  );
  const nav = five
    .split("<nav")[1]
    .split("</nav>")[0]
    .replace(/<[^>]+>/g, "");
  assert.match(
    nav,
    /第一球.*第二球.*第三球.*第四球.*第五球.*前三球.*中三球.*后三球.*总和\/龙虎.*斗牛.*梭哈/,
  );
  const middle = await render("重庆时时彩", "中三球", [
    { play: "中三", choice: "顺子", label: "中三 顺子", odds: "14.0000" },
  ]);
  assert.match(middle, /中三 顺子 赔率 14/);
  assert.doesNotMatch(middle, /中三 顺子 赔率 14[^>]*disabled/);
  assert.equal(
    (middle.match(/中三 [^ ]+ 赔率 [0-9.]+[^>]*disabled/g) || []).length,
    4,
  );
  assert.doesNotMatch(middle, /中三 [^ ]+ 赔率 未开放/);
  assert.match(
    await render("重庆时时彩", "斗牛", []),
    /斗牛 没牛 赔率.*斗牛 测试 赔率/,
  );
  assert.match(
    await render("重庆时时彩", "总和\/龙虎", []),
    /虎 赔率.*龙 赔率/,
  );
  assert.match(
    await render("重庆时时彩", "梭哈", []),
    /梭哈 顺子 赔率 未开放[^>]*disabled/,
  );
  for (const [index, game] of [
    "福彩3D",
    "体彩排列3",
    "加拿大28(3D)",
    "宾果28(3D)",
  ].entries()) {
    const odds = String(8 + index);
    const html = await render(game, "第一球", [
      { play: "第一球", choice: "0", label: "第一球 0", odds },
    ]);
    assert.ok(html.includes("第一球 0 赔率 " + odds), game);
    // 金额栏也有「梭哈」按钮，玩法隔离只检查分组导航。
    assert.doesNotMatch(html.split("</nav>")[0], /第五球|中三球|梭哈/);
  }
  const pc = await render("加拿大PC28", "第1球", [
    { play: "定位", choice: "第1球 3", label: "百3", odds: "9.0000" },
  ]);
  assert.match(pc, /百3 赔率 9/);
  assert.doesNotMatch(pc.split("</nav>")[0], /梭哈/);
});

test("聊天室复用原页面，弹窗内的订单和开奖筛选不继承外层查询参数", async (t) => {
  const { createRouter, createMemoryHistory } = await import("vue-router");
  const server = await renderServer(t);
  const { default: Pages } = await server.ssrLoadModule(
    "/src/components/RoomPages.vue",
  );
  const { store } = await server.ssrLoadModule("/src/store.ts");
  const game = "福彩3D";
  store.games = [{ title: game, enabled: 1 }];
  store.tasks = [
    { id: "测试任务", game, tag: "停押标签", status: "已停押" },
    { id: "其他任务", game, status: "进行中" },
  ];
  const outer = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: "/game/:gameId/:playId", component: {} }],
  });
  const original = "/game/fc3d/chat?view=detail&search=outside";
  await outer.push(original);
  for (const [path, text] of [
    ["/profile/info", "账户余额"],
    ["/profile/avatar", "当前头像"],
    ["/profile/ledger", "交易类型"],
    ["/tasks", "停押标签"],
    ["/orders", "未结主单"],
    ["/settled", "已结主单"],
    ["/orders?view=detail&master=123", "主单 M123"],
    ["/results", "最近 50 期"],
    ["/reports", "报表查询"],
    ["/announcements", "系统公告"],
    ["/rules", "游戏规则"],
  ]) {
    const app = createSSRApp(Pages, { path, game, mobile: true });
    app.use(outer);
    const html = await renderToString(app);
    assert.ok(html.includes(text), path + " " + text);
    assert.doesNotMatch(html, /其他任务|outside/);
    assert.equal(outer.currentRoute.value.fullPath, original);
  }
});

test("未结和已结主单显示笔数及合计，弹窗与独立详单、小票显示单注金额及成交赔率", async (t) => {
  const server = await renderServer(t);
  const { createRouter, createMemoryHistory } = await import("vue-router");
  const { default: Pages } = await server.ssrLoadModule(
    "/src/components/RoomPages.vue",
  );
  const { default: Orders } = await server.ssrLoadModule(
    "/src/components/OrdersPage.vue",
  );
  const { default: Receipt } = await server.ssrLoadModule(
    "/src/components/OrderReceipt.vue",
  );
  const { store, clock } = await server.ssrLoadModule("/src/store.ts");
  const game = "福彩3D";
  store.games = [{ title: game, enabled: 1 }];
  const base = {
    game,
    batch: "abc",
    time: clock.day.replaceAll("-", "/") + " 08:00:00",
    period: "001",
    tag: "",
    prize: 0,
  };
  for (const settled of [false, true]) {
    const path = settled ? "/settled" : "/orders";
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path, component: Orders }],
    });
    store.orders = [
      {
        ...base,
        id: "2",
        content: "第一球 0",
        amount: 100.25,
        odds: "8.0000",
        status: settled ? "未中奖" : "未结算",
      },
      {
        ...base,
        id: "1",
        content: "第一球 单",
        amount: 20,
        odds: "1.9875",
        status: settled ? "已中奖" : "未结算",
        prize: settled ? 39.75 : 0,
      },
    ];
    const render = async (url, room) => {
      if (room)
        return renderToString(
          createSSRApp(Pages, { path: url, game, mobile: true }),
        );
      await router.push(url);
      const app = createSSRApp(Orders, { settled });
      app.use(router);
      return renderToString(app);
    };
    for (const room of [false, true]) {
      assert.match(await render(path, room), /2 \/ 120\.25/);
      const detail = await render(path + "?view=detail&master=abc", room);
      assert.doesNotMatch(detail, /order-statistics|aria-label="选择游戏"/);
      const linked = await render(
        path + "?game=" + encodeURIComponent(game),
        room,
      );
      assert.ok(linked.includes("当前彩种：" + game));
      assert.match(detail, /100\.25 \/ 8</);
      assert.match(detail, /20\.00 \/ 1\.9875</);
      assert.doesNotMatch(detail, /1 \/ 100\.25/);
    }
    const receipt = await renderToString(
      createSSRApp(Receipt, { detail: store.orders[1] }),
    );
    assert.match(receipt, /金额<\/dt><dd>20\.00/);
    assert.match(receipt, /下注赔率<\/dt><dd>1\.9875/);
    delete store.orders[0].odds;
    assert.match(await render(path + "?view=detail", true), /100\.25 \/ —/);
  }
  // 同一已结批次第一行是撤单时，仍需展示其余有效明细的输赢。
  store.orders[0].status = "已撤销";
  const mixed = await renderToString(
    createSSRApp(Pages, { path: "/settled", game }),
  );
  assert.match(mixed, /class="positive">19\.75</);
});
