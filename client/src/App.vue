<script setup lang="ts">
import RewardPanel from "./components/RewardPanel.vue";
import RuleText from "./components/RuleText.vue";
/** 参考会员客户端外壳：顶部菜单、彩种导航、账户栏与独立页面全部由路由关联。 */
import { computed, ref, watch, onMounted, onUnmounted } from "vue";
import { useRoute, useRouter } from "vue-router";
import { Bell, BellOff, Settings2, X, Check, Menu } from "lucide-vue-next";
import {
  games,
  playsFor,
  profilePages,
  gamePath,
  profilePath,
} from "./catalog";
import {
  availableGames,
  mergeGameOrder,
  store,
  clock,
  tick,
  todayProfit,
  results,
  type Order,
} from "./store";
import { provideGameFeed } from "./game-feed";
import { sound, enableAudio, stopAudio } from "./sound";
import { showHomeNotice } from "./home-notice";
import AccessPage from "./components/AccessPage.vue";
import AgentPage from "./components/AgentPage.vue";
import {
  member as sessionAccount,
  api,
  savePrefs,
  syncGameAccess,
  syncMember,
} from "./session";
import GameBack from "./components/GameBack.vue";
import RoomRules from "./components/RoomRules.vue";
import RoomPages from "./components/RoomPages.vue";
import OrderReceipt from "./components/OrderReceipt.vue";
import AnnouncementsPage from "./components/AnnouncementsPage.vue";
import GameRoom from "./components/GameRoom.vue";
import MobileApp from "./components/MobileApp.vue";
import GameBoard from "./components/GameBoard.vue";
import RoadPanel from "./components/RoadPanel.vue";
import QuickPage from "./components/QuickPage.vue";
import OrdersPage from "./components/OrdersPage.vue";
import PersonalReport from "./components/PersonalReport.vue";
import ReportsPage from "./components/ReportsPage.vue";
import DrawOverview from "./components/DrawOverview.vue";
import ResultsPage from "./components/ResultsPage.vue";
import AvatarPage from "./components/AvatarPage.vue";
import ProfilePage from "./components/ProfilePage.vue";
import RulesPage from "./components/RulesPage.vue";
const route = useRoute(),
  router = useRouter(),
  game = ref(games[0].name),
  play = ref("主势盘"),
  toast = ref(""),
  modal = ref(""),
  mobileMenu = ref(false),
  theme = ref(localStorage.getItem("cq3d-theme") || "standard"),
  latency = ref("待检测"),
  presets = ref(store.presets.join(",")),
  sortGames = ref<string[]>([]),
  sortLoading = ref(false),
  detail = ref<Order | null>(null),
  dragIndex = ref(-1);
let timer: ReturnType<typeof setInterval>,
  toastTimer: ReturnType<typeof setTimeout>;
const viewportMobile = ref(
  typeof window !== "undefined" &&
    window.matchMedia("(max-width: 700px)").matches,
);
const mobileLayout = computed(
  () =>
    viewportMobile.value ||
    route.query.layout === "mobile" ||
    route.path === "/home" ||
    route.path.startsWith("/mobile/"),
);
/** 跟随窗口尺寸切换外壳，业务数据和路由保持共享。 */
function resizeLayout(event: MediaQueryListEvent) {
  viewportMobile.value = event.matches;
}
const isAuth = computed(() =>
    ["/login", "/register", "/recover", "/agent/login"].includes(route.path),
  ),
  isGame = computed(() => route.path.startsWith("/game/")),
  isProfile = computed(() => route.path.startsWith("/profile/")),
  isOrders = computed(() => ["/orders", "/settled"].includes(route.path)),
  isReports = computed(() => route.path.startsWith("/reports")),
  plays = computed(() => playsFor(game.value)),
  profileTab = computed(
    () =>
      (profilePages.find((p) => p.id === route.params.tab) || profilePages[0])
        .name,
  );
const roomOpen = ref(false);
const roomPage = ref("");
watch(
  () => route.fullPath,
  () => {
    roomPage.value = "";
  },
);
/** 聊天时只切换弹窗内的内容，其他页面保留可分享的地址。 */
function openPage(path: string) {
  if (isGame.value && roomOpen.value) roomPage.value = path;
  else void router.push(path);
}
const latest = computed(() => results(game.value)[0]),
  pending = computed(() => store.orders.filter((o) => o.status === "未结算")),
  pendingAmount = computed(() =>
    pending.value.reduce((s, o) => s + o.amount, 0),
  ),
  profit = computed(() => todayProfit(store.orders, clock.day));
/** 只检测当前部署的真实延迟，不提供虚构备用线路。 */
async function measure() {
  const start = performance.now();
  latency.value = "检测中";
  try {
    await api("session", "member");
    latency.value = Math.round(performance.now() - start) + " ms";
  } catch {
    latency.value = "连接失败";
  }
}
watch(modal, async (value, _, cleanup) => {
  if (value === "线路切换") void measure();
  if (value === "快捷金额") presets.value = store.presets.join(",");
  if (value !== "彩种排序") return;
  // 打开时先核对后台状态，不短暂显示上一次打开时的名单。
  let closed = false;
  cleanup(() => {
    closed = true;
  });
  sortLoading.value = true;
  sortGames.value = [];
  dragIndex.value = -1;
  try {
    const login = await syncGameAccess();
    if (closed) return;
    if (!login || login !== sessionAccount.value)
      throw new Error("登录状态已变化，请刷新页面");
    sortGames.value = [...availableGames.value];
  } catch (e) {
    if (!closed) {
      modal.value = "";
      notify((e as Error).message);
    }
  } finally {
    if (!closed) sortLoading.value = false;
  }
});
const nav = [
  { name: "未结明细", path: "/orders" },
  { name: "今天已结", path: "/settled" },
  { name: "报表查询", path: "/reports" },
  { name: "开奖结果", path: "/results" },
  { name: "个人资讯", path: "/profile/info" },
  { name: "游戏规则", path: "/rules" },
];
const money = (n: number) =>
  n.toLocaleString("zh-CN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
/** 路由是玩法和页签的唯一身份来源，刷新及浏览器前后退都恢复对应页面。 */
watch(
  () => route.fullPath,
  () => {
    const found =
      games.find((g) => g.id === route.params.gameId) ||
      games.find((g) => g.name === route.query.game);
    if (found && availableGames.value.includes(found.name))
      game.value = found.name;
    else if (!availableGames.value.includes(game.value))
      game.value = availableGames.value[0] || "";
    if (isGame.value) {
      // 明确指定的选号子页和走势页保留直达入口。
      roomOpen.value =
        game.value === "重庆时时彩" ||
        (route.params.playId !== "trend" &&
          route.query.view !== "board" &&
          !route.query.tab &&
          !route.query.sub);
      play.value = (
        plays.value.find((p) => p.id === route.params.playId) || plays.value[0]
      ).name;
    }
    mobileMenu.value = false;
  },
  { immediate: true },
);
watch(sessionAccount, () => {
  modal.value = "";
  presets.value = store.presets.join(",");
  sortGames.value = [];
});
provideGameFeed(() => (isGame.value ? game.value : ""));
watch(sound, (v) => {
  if (v) enableAudio();
  else stopAudio();
  localStorage.setItem("cq3d-draw-sound", v ? "on" : "off");
});
watch(theme, (v) => localStorage.setItem("cq3d-theme", v));
watch(modal, (v) => (document.body.style.overflow = v ? "hidden" : ""));
/** 页面状态提示统一反馈操作结果。 */
function notify(text: string) {
  toast.value = text;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (toast.value = ""), 3500);
}
/** 根据彩种与玩法目录定位页面，避免按钮维护重复路径。 */
function goGame(name: string, p?: string) {
  if (!name) return void router.push("/home");
  roomOpen.value = p !== "结果走势";
  router.push(gamePath(name, p));
}
/** 统一判断全局菜单与子页的选中状态。 */
function active(path: string) {
  return (
    route.path === path ||
    (path.startsWith("/profile") && isProfile.value) ||
    (path === "/reports" && isReports.value)
  );
}
/** 服务端撤销会话后重载，清除当前页面内存中的会员信息。 */
async function signOut() {
  try {
    await api("logout", "member");
    location.replace("#/login");
    location.reload();
  } catch (e) {
    notify((e as Error).message);
  }
}
/** 打开指定订单的只读详情弹窗。 */
function showDetail(order: Order) {
  detail.value = order;
  modal.value = "订单详情";
}
/** 快捷金额校验后保存，下次打开玩法页面复用同一设置。 */
async function savePresets() {
  const values = presets.value.split(/[,，]/).map(Number);
  if (
    !values.length ||
    values.length > 10 ||
    values.some((n) => !Number.isFinite(n) || n < 1 || n > 100000)
  )
    return notify("请填写最多10个1～100000之间的金额，以逗号分隔");
  try {
    await savePrefs({ presets: values });
  } catch (e) {
    return notify((e as Error).message);
  }
  modal.value = "";
  notify("快捷金额已保存");
}
/** 排序同时提供拖动与按钮操作，以兼容手机和键盘。 */
async function saveOrder() {
  try {
    await savePrefs({
      gameOrder: mergeGameOrder(store.gameOrder, sortGames.value),
    });
    modal.value = "";
    notify("彩种顺序已保存");
  } catch (e) {
    notify((e as Error).message);
  }
}
/** 上下移动彩种条目。 */
function move(index: number, delta: number) {
  const next = index + delta;
  if (next < 0 || next >= sortGames.value.length) return;
  [sortGames.value[index], sortGames.value[next]] = [
    sortGames.value[next],
    sortGames.value[index],
  ];
}
/** 提交拖放排序草稿，保存前不修改导航顺序。 */
function drop(index: number) {
  if (dragIndex.value < 0) return;
  const [item] = sortGames.value.splice(dragIndex.value, 1);
  sortGames.value.splice(index, 0, item);
  dragIndex.value = -1;
}
/** 允许键盘关闭全局弹窗和移动端菜单。 */
function escape(event: KeyboardEvent) {
  if (event.key === "Escape") {
    modal.value = "";
    mobileMenu.value = false;
  }
}
// 会员接口已按发布时间、编号倒序返回首页公告，手动查看仍使用完整列表。
const homeNotice = computed(() => store.notices[0]);
const rewardPanel = ref<InstanceType<typeof RewardPanel> | null>(null);
const modalTitle = computed(() => {
  if (modal.value === "系统公告") return homeNotice.value?.title || modal.value;
  if (modal.value === "奖励") return rewardPanel.value?.title || modal.value;
  return modal.value;
});
/** 仅进入首页时尝试自动弹出，页面停留、余额同步和定时刷新都不重新触发。 */
function enterHome() {
  if (route.path !== "/home") {
    if (modal.value === "系统公告") modal.value = "";
    return;
  }
  if (!homeNotice.value?.body) return;
  void showHomeNotice(() => {
    if (
      route.path !== "/home" ||
      !sessionAccount.value ||
      !homeNotice.value?.body ||
      modal.value
    )
      return false;
    modal.value = "系统公告";
    return true;
  });
}
onMounted(() => {
  enterHome();
  watch(() => route.path, enterHome);
  // 排序弹窗、开奖和投注记录页共用启用名单刷新任务。
  watch(
    () =>
      modal.value === "彩种排序" ||
      ["/results", "/orders", "/settled"].includes(route.path),
    (active, _, cleanup) => {
      if (!active) return;
      const refresh = () => {
        if (!document.hidden) void syncGameAccess().catch(() => {});
      };
      const interval = setInterval(refresh, 15000);
      document.addEventListener("visibilitychange", refresh);
      cleanup(() => {
        clearInterval(interval);
        document.removeEventListener("visibilitychange", refresh);
      });
    },
    { immediate: true },
  );
  watch(availableGames, (games) => {
    if (modal.value === "彩种排序" && !sortLoading.value) {
      // 移除已停用的草稿项，新启用项沿用原顺序，保留其余未保存的调整。
      const draft = sortGames.value.filter((name) => games.includes(name));
      sortGames.value = mergeGameOrder(games, draft);
      dragIndex.value = -1;
    }
    if (
      route.path === "/results" &&
      route.query.game &&
      !games.includes(String(route.query.game))
    ) {
      void router.replace({
        path: "/results",
        query: { layout: route.query.layout },
      });
    }
  });
  window
    .matchMedia("(max-width: 700px)")
    .addEventListener("change", resizeLayout);
  // 离开房间或断线时补查未结订单，正常在线由私有结算消息触发刷新。
  timer = setInterval(() => {
    tick();
    if (
      sessionAccount.value &&
      pending.value.length &&
      !route.path.startsWith("/agent") &&
      !document.hidden
    )
      void syncMember().catch(() => {});
  }, 30000);
  window.addEventListener("pointerdown", enableAudio);
  window.addEventListener("click", enableAudio);
  window.addEventListener("keydown", enableAudio);
  window.addEventListener("keydown", escape);
});
onUnmounted(() => {
  window
    .matchMedia("(max-width: 700px)")
    .removeEventListener("change", resizeLayout);
  clearInterval(timer);
  clearTimeout(toastTimer);
  window.removeEventListener("pointerdown", enableAudio);
  window.removeEventListener("click", enableAudio);
  window.removeEventListener("keydown", enableAudio);
  window.removeEventListener("keydown", escape);
  document.body.style.overflow = "";
});
</script>
<template>
  <AccessPage v-if="isAuth" :key="route.fullPath" />
  <AgentPage v-else-if="route.path === '/agent'" />
  <PersonalReport v-else-if="route.path === '/PersonalReport'" />
  <MobileApp
    v-else-if="mobileLayout"
    :game="game"
    :play="play"
    :account="sessionAccount"
    :profile-tab="profileTab"
    @notice="notify"
    @modal="modal = $event"
    @detail="showDetail"
  />
  <div v-else class="reference-app" :class="['theme-' + theme]">
    <header
      :data-chat="(isGame && roomOpen) || undefined"
      class="reference-header"
    >
      <GameBack v-if="isGame" />
      <button class="reference-logo" @click="goGame(game)">
        <img src="/game-icon.png?v=lotto7" width="38" height="38" alt="" />
        {{ store.branding.name }}
      </button>
      <div v-if="latest" class="reference-latest">
        <div>
          <strong>{{ game }}</strong><small>第{{ latest.period }}期开奖</small>
        </div>
        <div>
          <div class="header-balls">
            <template v-for="(n, i) in latest.nums" :key="i"
              ><span v-if="i">+</span
              ><b :class="['ball-red', 'ball-green', 'ball-blue'][i % 3]">{{
                n
              }}</b></template
            ><span>=</span><b class="ball-red">{{ latest.sum }}</b>
          </div>
          <small
            >{{
              latest.sum >= (latest.nums.length === 5 ? 23 : 14) ? "大" : "小"
            }}{{ latest.sum % 2 ? "单" : "双" }}　{{
              latest.nums.length === 5
                ? latest.nums[0] === latest.nums[4]
                  ? "和"
                  : latest.nums[0] > latest.nums[4]
                    ? "龙"
                    : "虎"
                : new Set(latest.nums).size === 1
                  ? "豹子"
                  : new Set(latest.nums).size === 2
                    ? "对子"
                    : "杂六"
            }}</small
          >
        </div>
      </div>
      <button
        class="mobile-only icon-button"
        aria-label="功能菜单"
        @click="mobileMenu = !mobileMenu"
      >
        <Menu :size="22" />
      </button>
      <nav class="reference-global-nav" :class="{ expanded: mobileMenu }">
        <button
          class="sound-button"
          :aria-pressed="sound"
          :aria-label="sound ? '关闭开奖提示音' : '开启开奖提示音'"
          @click="
            sound = !sound;
            notify(sound ? '已开启开奖提示音' : '已关闭开奖提示音');
          "
        >
          <component :is="sound ? Bell : BellOff" :size="17" /></button
        ><button @click="modal = '线路切换'">线路检测</button
        ><button
          v-for="n in nav"
          :key="n.path"
          :class="{ active: active(n.path) }"
          @click="openPage(n.path)"
        >
          {{ n.name }}</button
        ><button @click="modal = '退出系统'">退出系统</button>
      </nav>
      <RoomRules v-if="isGame && roomOpen" :key="game" :game="game" />
    </header>
    <nav class="reference-game-nav">
      <button class="home-button" aria-label="游戏大厅" @click="goGame(game)">
        ◆</button
      ><button
        v-for="g in availableGames"
        :key="g"
        :class="{ active: game === g }"
        @click="goGame(g)"
      >
        {{ g }}</button
      ><button class="reference-settings" @click="modal = '彩种排序'">
        <Settings2 :size="18" />设置
      </button>
    </nav>
    <div v-if="game" class="reference-play-nav">
      <span class="reference-handicap"
        ><button
          class="icon-button"
          aria-label="界面设置"
          @click="modal = '界面设置'"
        >
          ⚙</button
        ><b>E</b></span
      >
      <div class="reference-play-links">
        <button
          v-for="p in plays.filter((p) => p.name !== '结果走势')"
          :class="{ active: isGame && play === p.name }"
          @click="goGame(game, p.name)"
        >
          {{ p.name }}
        </button>
      </div>
      <button
        v-if="game === '加拿大PC28'"
        class="reference-trend-link"
        @click="goGame(game, '结果走势')"
      >
        结果走势
      </button>
    </div>
    <div class="reference-workspace" :class="{ 'full-workspace': isOrders }">
      <aside v-if="!isOrders" class="reference-account">
        <h3>
          账户信息
          <span
            ><button
              v-for="t in [
                { id: 'warm', label: '暖色' },
                { id: 'standard', label: '标准' },
                { id: 'contrast', label: '高对比' },
              ]"
              :key="t.id"
              :class="['theme-swatch', t.id, { selected: theme === t.id }]"
              :aria-label="t.label + '主题'"
              @click="theme = t.id"
            ></button
          ></span>
        </h3>
        <dl>
          <div>
            <dt>会员账号：</dt>
            <dd>{{ sessionAccount }}</dd>
          </div>
          <div>
            <dt>今日输赢：</dt>
            <dd :class="profit >= 0 ? 'positive' : 'negative'">
              <button
                v-if="isGame && roomOpen"
                class="text-button"
                @click="openPage('/settled')"
              >
                {{ money(profit) }}
              </button>
              <template v-else>{{ money(profit) }}</template>
            </dd>
          </div>
          <div>
            <dt>现金额度：</dt>
            <dd>
              <button
                v-if="isGame && roomOpen"
                class="text-button"
                @click="openPage('/profile/info')"
              >
                {{ money(store.balance) }}
              </button>
              <template v-else>{{ money(store.balance) }}</template>
            </dd>
          </div>
          <div>
            <dt>未结金额：</dt>
            <dd>
              <button class="text-button" @click="openPage('/orders')">
                {{ money(pendingAmount) }}
              </button>
            </dd>
          </div>
        </dl>
        <div class="account-quick-links">
          <button @click="openPage(profilePath('账变明细'))">账变明细</button>
        </div>
        <button
          v-if="isGame && !roomOpen"
          class="secondary"
          @click="roomOpen = true"
        >
          进入群聊
        </button>
      </aside>
      <main class="reference-content">
        <section
          v-if="isGame && roomOpen"
          style="
            height: clamp(450px, 68vh, 860px);
            display: flex;
            flex-direction: column;
          "
        >
          <GameRoom
            :key="game"
            :game="game"
            @presets="modal = '快捷金额'"
            @notice="notify"
          />
        </section>
        <template v-else-if="isGame"
          ><div v-if="play === '快译'" class="reference-game-layout">
            <QuickPage
              :game="game"
              @notice="notify"
              @detail="showDetail"
            /><RoadPanel :game="game" />
          </div>
          <GameBoard
            v-else
            :game="game"
            :play="play"
            @presets="
              presets = store.presets.join(',');
              modal = '快捷金额';
            "
            @notice="notify"
        /></template>
        <OrdersPage
          v-else-if="isOrders"
          :settled="route.path === '/settled'"
          @notice="notify"
          @detail="showDetail"
        />
        <ReportsPage v-else-if="isReports" />
        <DrawOverview
          v-else-if="route.path === '/results' && !route.query.game"
        />
        <ResultsPage v-else-if="route.path === '/results'" :game="game" />
        <AvatarPage
          v-else-if="route.path === '/profile/avatar'"
          @back="router.replace('/profile/info')"
          @notice="notify"
        />
        <ProfilePage v-else-if="isProfile" :tab="profileTab" @notice="notify" />
        <RulesPage v-else-if="route.path === '/rules'" :game="game" />
        <AnnouncementsPage v-else-if="route.path === '/announcements'" />
      </main>
    </div>
    <RoomPages
      v-if="isGame && roomOpen && roomPage"
      :path="roomPage"
      :game="game"
      @close="roomPage = ''"
    />
    <footer v-if="store.notices.length" class="reference-footer">
      <span>● {{ store.notices[0]?.title }}</span
      ><button @click="openPage('/announcements')">更多</button>
    </footer>
  </div>
  <Transition name="toast"
    ><div class="toast" v-if="toast" role="status">
      <Check :size="16" />{{ toast }}
    </div></Transition
  >
  <div v-if="modal" class="modal-backdrop" @click.self="modal = ''">
    <section class="modal" role="dialog" aria-modal="true" :aria-label="modalTitle">
      <header :class="{ 'reward-header': modal === '奖励' }">
        <h2>{{ modalTitle }}</h2>
        <button class="icon-button" aria-label="关闭弹窗" @click="modal = ''">
          <X :size="20" />
        </button>
      </header>
      <RewardPanel v-if="modal === '奖励'" ref="rewardPanel" />
      <div v-else class="modal-body">
        <template v-if="modal === '系统公告'">
          <article v-if="homeNotice" class="home-announcement">
            <RuleText :value="homeNotice.body" />
          </article>
          <button class="primary wide" @click="modal = ''">我知道了</button>
        </template>
        <OrderReceipt
          v-else-if="modal === '订单详情' && detail"
          :detail="detail"
          @notice="notify"
        />
        <template v-else-if="modal === '快捷金额'"
          ><label
            >预设金额<input
              v-model="presets"
              placeholder="用逗号分隔，最多 10 项"
          /></label>

          <button class="primary wide" @click="savePresets">
            保存
          </button></template
        >
        <template v-else-if="modal === '彩种排序'">
          <p v-if="sortLoading" role="status">正在加载…</p>
          <p v-else-if="!sortGames.length">暂无已启用彩种</p>
          <div
            v-for="(g, i) in sortGames"
            :key="g"
            class="sort-row"
            draggable="true"
            @dragstart="dragIndex = i"
            @dragover.prevent
            @drop.prevent="drop(i)"
          >
            <span>☰ {{ g }}</span
            ><button class="secondary" :disabled="i === 0" @click="move(i, -1)">
              上移</button
            ><button
              class="secondary"
              :disabled="i === sortGames.length - 1"
              @click="move(i, 1)"
            >
              下移
            </button>
          </div>
          <button
            v-if="sortGames.length"
            class="primary wide"
            @click="saveOrder"
          >
            确定
          </button></template
        >
        <template v-else-if="modal === '线路切换'">
          <button class="line-option" @click="measure">
            <span>{{ store.branding.line }} <Check :size="16" /></span
            ><span>{{ latency }}</span>
          </button>
        </template>
        <template v-else-if="modal === '界面设置'"
          ><label
            >界面主题<select v-model="theme">
              <option value="standard">标准</option>
              <option value="warm">暖色</option>
              <option value="contrast">高对比</option>
            </select></label
          ><label class="checkline"
            ><input type="checkbox" v-model="sound" />开奖提示音</label
          ><button
            class="primary wide"
            @click="
              modal = '';
              notify('界面设置已保存');
            "
          >
            确定
          </button></template
        >
        <template v-else-if="modal === '退出系统'"
          ><p>确认退出登录？</p>
          <button class="primary wide" @click="signOut">
            确定退出
          </button></template
        >
      </div>
    </section>
  </div>
</template>
