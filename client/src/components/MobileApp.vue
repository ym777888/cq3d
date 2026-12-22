<script setup lang="ts">
import { sound } from "../sound";
import MobileFunds from "./MobileFunds.vue";
import MobileMemberCenter from "./MobileMemberCenter.vue";
import MobileTabs from "./MobileTabs.vue";
import AvatarPage from "./AvatarPage.vue";
import AvatarSprite from "./AvatarSprite.vue";
import { avatar, syncMember, syncGameAccess } from "../session";
/** 独立移动客户端外壳，依据mbd参考站组织首页、聊天、点击版和抽屉菜单。 */
import { computed, ref, watch, onMounted, onUnmounted, nextTick } from "vue";
import { useRoute, useRouter } from "vue-router";
import {
  Headset,
  History,
  Menu,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  UserRound,
  RefreshCw,
  Bell,
  BellOff,
  Home,
  Network,
  ClipboardList,
  ClipboardCheck,
  ChartPie,
  CalendarDays,
  ReceiptText,
  BookOpen,
  FileText,
  ChartNoAxesCombined,
  LogOut,
  Grid3X3,
  LockKeyhole,
  Wallet,
} from "lucide-vue-next";
import { gamePath, profilePath, profilePages } from "../catalog";
import {
  availableGames,
  homeDrawLabel,
  type DrawTime,
  store,
  clock,
  todayProfit,
  results,
  type Order,
} from "../store";
import MobileGameBoard from "./MobileGameBoard.vue";
import GameBack from "./GameBack.vue";
import GameRoom from "./GameRoom.vue";
import OrdersPage from "./OrdersPage.vue";
import ReportsPage from "./ReportsPage.vue";
import DrawOverview from "./DrawOverview.vue";
import ProfilePage from "./ProfilePage.vue";
import RulesPage from "./RulesPage.vue";
const props = defineProps<{
    game: string;
    play: string;

    account: string;
    profileTab: string;
  }>(),
  emit = defineEmits<{
    notice: [text: string];
    modal: [name: string];
    detail: [order: Order];
  }>(),
  route = useRoute(),
  router = useRouter();
const drawer = ref(false),
  gamePicker = ref(false),
  board = ref(route.query.view === "board"),
  pausedOpen = ref(false);
const isHome = computed(() => route.path === "/home"),
  isGame = computed(() => route.path.startsWith("/game/")),
  isAvatar = computed(() => route.path === "/profile/avatar"),
  isResults = computed(() => route.path === "/results"),
  drawHistory = computed(() => isResults.value && !!route.query.game),
  isService = computed(() => route.path === "/mobile/service"),
  withTabs = computed(() =>
    ["/home", "/results", "/mobile/profile"].includes(route.path),
  ),
  isCenter = computed(() => route.path === "/mobile/profile"),
  profileTitle = computed(() => {
    switch (route.path) {
      case "/profile/info":
        return "基本资料";
      case "/profile/password":
        return "修改密码";
      case "/profile/ledger":
        return "交易流水";
      default:
        return "";
    }
  }),
  isProfile = computed(() => route.path.startsWith("/profile/")),
  isOrders = computed(() => ["/orders", "/settled"].includes(route.path)),
  isReports = computed(() => route.path.startsWith("/reports"));
const fundsPage = ref<InstanceType<typeof MobileFunds>>();
const fundsTitle = computed(() =>
  route.path === "/mobile/deposit"
    ? "充值"
    : route.path === "/mobile/withdraw"
      ? "提现"
      : "",
);
/** 统一控制标题栏的游戏和菜单按钮，充提另用记录入口。 */
const showHeaderActions = computed(
  () =>
    !isService.value &&
    !isAvatar.value &&
    !isResults.value &&
    !isOrders.value &&
    !isGame.value &&
    !["/announcements", "/rules"].includes(route.path) &&
    !fundsTitle.value &&
    !profileTitle.value,
);
const title = computed(() =>
  isService.value
    ? "在线客服"
    : isHome.value
      ? store.branding.name
      : isGame.value
        ? props.game
        : isAvatar.value
          ? "设置头像"
          : profileTitle.value
            ? profileTitle.value
            : isCenter.value || isProfile.value
              ? "个人中心"
              : isOrders.value
                ? "投注记录"
                : isReports.value
                  ? "两周报表"
                  : route.path === "/results"
                    ? "开奖结果"
                    : route.path === "/rules"
                      ? "游戏规则"
                      : "系统公告",
);
const latest = computed(() => results(props.game)[0]),
  pending = computed(() =>
    store.orders
      .filter((o) => o.status === "未结算")
      .reduce((s, o) => s + o.amount, 0),
  ),
  profit = computed(() => todayProfit(store.orders, clock.day));
/** 只按已发布的三球展示形态，不参与判奖。 */
const pcShape = computed(() => {
  const result = latest.value;
  if (props.game !== "加拿大PC28" || !result) return "";
  const digits = [...result.nums].sort((a, b) => a - b);
  const count = new Set(digits).size;
  const shape =
    count === 1
      ? "豹子"
      : count === 2
        ? "对子"
        : digits[2] - digits[0] === 2
          ? "顺子"
          : "杂六";
  return (
    (result.sum <= 5 ? "极小" : result.sum >= 22 ? "极大" : "无极") +
    " " +
    shape
  );
});
const personalTabs = [
  { name: "个人资讯", tab: "会员资料", icon: FileText },
  { name: "修改密码", tab: "修改密码", icon: LockKeyhole },
];
const menu = [
  { name: "快捷金额", path: "快捷金额", icon: Wallet, color: "#358be3" },
  { name: "彩种排序", path: "彩种排序", icon: Grid3X3, color: "#358be3" },
  { name: "系统公告", path: "/announcements", icon: Bell, color: "#358be3" },
  { name: "线路检测", path: "line", icon: Network, color: "#358be3" },
  { name: "主页", path: "/home", icon: Home, color: "#9cb34d" },
  {
    name: "个人中心",
    path: "/mobile/profile",
    icon: UserRound,
    color: "#ca7dda",
  },
  { name: "未结明细", path: "/orders", icon: ClipboardList, color: "#e89d43" },
  {
    name: "今日已结",
    path: "/settled",
    icon: ClipboardCheck,
    color: "#e76b70",
  },
  {
    name: "个人报表",
    path: "/PersonalReport",
    icon: ChartPie,
    color: "#b42110",
  },
  { name: "两周报表", path: "/reports", icon: CalendarDays, color: "#5bc2ad" },
  {
    name: "账变明细",
    path: profilePath("账变明细"),
    icon: ReceiptText,
    color: "#5bc2ad",
  },
  {
    name: "开奖结果",
    path: "/results",
    icon: ChartNoAxesCombined,
    color: "#e76b70",
  },
  { name: "游戏规则", path: "/rules", icon: BookOpen, color: "#4675a5" },
  { name: "安全退出", path: "logout", icon: LogOut, color: "#888" },
];
// “我的”仅展示指定入口，其他页面仍使用完整抽屉菜单。
const memberMenu = menu.filter((item) =>
  ["快捷金额", "彩种排序", "/announcements", "line", "/rules"].includes(
    item.path,
  ),
);
watch(
  () => route.fullPath,
  () => {
    drawer.value = false;
    gamePicker.value = false;
  },
);
/** 刷新余额和订单，同时校准日期。 */
async function refresh() {
  try {
    await syncMember();
    emit("notice", "会员数据已同步");
  } catch (e) {
    emit("notice", (e as Error).message);
  }
}
/** 手机首页进入游戏默认打开两面／主盘，聊天和点击版共用该彩种身份。 */
function chooseGame(name: string) {
  gamePicker.value = false;
  board.value = false;
  router.push(gamePath(name, name === "加拿大PC28" ? "主势盘" : "两面"));
}
/** 个人中心列表与其他页面的抽屉共用操作，子页保留移动布局和返回位置。 */
function navigate(path: string) {
  drawer.value = false;
  if (["快捷金额", "彩种排序"].includes(path)) emit("modal", path);
  else if (path === "line") emit("modal", "线路切换");
  else if (path === "logout") emit("modal", "退出系统");
  else if (isCenter.value) {
    router.push({ path, query: { layout: "mobile", from: "/mobile/profile" } });
  } else router.push(path);
}
/** 资料页先返回个人中心，其余页面返回首页。 */
function back() {
  if (drawHistory.value) {
    const previous = router.options.history.state.back;
    if (
      typeof previous === "string" &&
      /^\/results(?:\?|$)/.test(previous) &&
      !previous.includes("game=")
    )
      router.back();
    else router.replace({ path: "/results", query: { layout: "mobile" } });
    return;
  }
  if (isAvatar.value) {
    const from = String(route.query.from || "");
    const path = [
      "/home",
      "/mobile/profile",
      ...profilePages.map((p) => profilePath(p.name)),
    ].includes(from)
      ? from
      : "/mobile/profile";
    router.replace({ path, query: { layout: "mobile" } });
    return;
  }
  router.push(
    fundsTitle.value ||
      isProfile.value ||
      route.query.from === "/mobile/profile"
      ? "/mobile/profile"
      : "/home",
  );
}
/** 返回当前页面时保持手机导航状态，不改变PC版的路由和外壳。 */
function closeOnEscape(event: KeyboardEvent) {
  if (event.key === "Escape") {
    drawer.value = false;
    gamePicker.value = false;
    pausedOpen.value = false;
  }
}
const drawTimes = ref(new Map<string, DrawTime>());
const lobbyNow = ref(Date.now());
/** 大厅与切换菜单共用名单请求。仅大厅逐秒更新，整批校时，不订阅各房间。 */
watch(
  () => (isHome.value ? "home" : gamePicker.value ? "picker" : ""),
  (view, _, cleanup) => {
    if (!view) return;
    let active = true,
      pending = false,
      offset = 0,
      refreshAt = 0;
    async function refresh() {
      if (document.hidden || pending) return;
      pending = true;
      try {
        await syncGameAccess((times, now) => {
          if (!active || view !== "home") return;
          offset = now - Date.now();
          lobbyNow.value = now;
          drawTimes.value = new Map(times.map((g) => [g.title, g]));
        });
      } catch {
        if (active) drawTimes.value.clear();
      } finally {
        pending = false;
        refreshAt = Date.now() + 15000;
      }
    }
    function update() {
      if (document.hidden) return;
      const previous = lobbyNow.value;
      lobbyNow.value = Date.now() + offset;
      // 到达开奖点立即补查一次，接口延迟时沿用常规刷新间隔。
      if (
        Date.now() >= refreshAt ||
        [...drawTimes.value.values()].some(
          (g) => g.draw && previous < g.draw && g.draw <= lobbyNow.value,
        )
      )
        void refresh();
    }
    void refresh();
    const timer = setInterval(
      view === "home" ? update : refresh,
      view === "home" ? 1000 : 15000,
    );
    document.addEventListener("visibilitychange", refresh);
    cleanup(() => {
      active = false;
      clearInterval(timer);
      drawTimes.value.clear();
      document.removeEventListener("visibilitychange", refresh);
    });
  },
  { immediate: true },
);
onMounted(() => window.addEventListener("keydown", closeOnEscape));
onUnmounted(() => window.removeEventListener("keydown", closeOnEscape));
</script>
<template>
  <div
    class="mb-app"
    :class="{
      'mb-with-tabs': withTabs,
      'mb-service-page': isService,
      'mb-game-page': isGame,
      'mb-chat-page': isGame && (!board || game === '加拿大PC28'),
    }"
  >
    <header v-if="!isCenter" class="mb-header">
      <template v-if="isHome"
        ><strong class="mb-logo"
          ><img src="/game-icon.png?v=lotto7" width="29" height="29" alt="" />
          {{ store.branding.name }}</strong
        ></template
      ><template v-else-if="isGame">
        <GameBack />
        <button class="mb-game-title" @click="gamePicker = true">
          {{ game }} <ChevronDown :size="15" /></button
        ><button class="mb-line" @click="emit('modal', '线路切换')">
          <span>{{ store.branding.line }}</span></button
        ><button
          class="mb-bell"
          :aria-pressed="sound"
          :aria-label="sound ? '关闭开奖提示音' : '开启开奖提示音'"
          @click="
            sound = !sound;
            emit('notice', sound ? '已开启开奖提示音' : '已关闭开奖提示音');
          "
        >
          <component
            :is="sound ? Bell : BellOff"
            :size="20"
          /></button></template
      ><template v-else
        ><button class="mb-back" aria-label="返回" @click="back">
          <ChevronLeft :size="24" />
        </button>
        <h1>{{ drawHistory ? "开奖记录" : fundsTitle || title }}</h1>
        <button
          v-if="showHeaderActions"
          class="mb-game-return"
          @click="chooseGame(game)"
        >
          ♧ 游戏
        </button></template
      ><button
        v-if="fundsTitle && route.query.view !== 'records'"
        class="mb-hamburger"
        :aria-label="fundsTitle + '记录'"
        @click="fundsPage?.switchTab(true)"
      >
        <History :size="23" />
      </button>
      <button
        v-else-if="showHeaderActions && !isHome"
        class="mb-hamburger"
        aria-label="打开手机菜单"
        @click="drawer = true"
      >
        <Menu :size="24" />
      </button>
    </header>
    <template v-if="!isAvatar && !profileTitle && (isHome || isProfile)"
      ><section class="mb-user-strip">
        <button
          class="mb-avatar"
          aria-label="设置头像"
          @click="
            router.push({
              path: '/profile/avatar',
              query: { layout: 'mobile', from: route.path },
            })
          "
        >
          <AvatarSprite :index="avatar" />
        </button>
        <div>
          <strong>{{ account }}</strong
          ><span v-if="isHome"
            >总余额:{{ store.balance.toFixed(2) }}
            <button aria-label="刷新余额" @click="refresh()">
              <RefreshCw :size="14" /></button
          ></span>
        </div>
        <button
          v-if="isHome"
          class="mb-personal-link"
          @click="router.push('/mobile/profile')"
        >
          <UserRound :size="20" /><span>个人中心</span></button
        ><span v-else class="mb-center-balance"
          >总余额：{{ store.balance.toFixed(2) }}</span
        >
      </section></template
    >
    <MobileMemberCenter
      v-if="isCenter"
      :account="account"
      :menu="memberMenu"
      @navigate="navigate"
      @refresh="refresh"
      @logout="navigate('logout')"
    />
    <MobileFunds
      v-else-if="fundsTitle"
      ref="fundsPage"
      :key="fundsTitle"
      :withdraw="fundsTitle === '提现'"
      :account="account"
    />
    <main v-else-if="isService" class="mb-service">
      <iframe
        v-if="store.branding.serviceUrl"
        title="在线客服"
        :src="store.branding.serviceUrl"
        referrerpolicy="no-referrer"
        sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-downloads"
      ></iframe>
      <template v-else>
        <Headset :size="44" :stroke-width="1.5" />
        <span>在线客服暂未开放</span>
      </template>
    </main>
    <AvatarPage
      v-else-if="isAvatar"
      mobile
      @back="back"
      @notice="emit('notice', $event)"
    />
    <section v-else-if="isHome" class="mb-home-content">
      <div class="mb-home-games">
        <button v-for="g in availableGames" :key="g" @click="chooseGame(g)">
          {{ g }}
          <span class="mb-home-draw">{{
            homeDrawLabel(drawTimes.get(g), lobbyNow)
          }}</span>
        </button>
      </div>
    </section>
    <template v-else-if="isProfile"
      ><nav v-if="!profileTitle" class="mb-personal-tabs">
        <button
          v-for="p in personalTabs"
          :key="p.tab"
          :class="{ active: profileTab === p.tab }"
          @click="
            router.push({
              path: profilePath(p.tab),
              query: { layout: 'mobile' },
            })
          "
        >
          <component :is="p.icon" :size="16" /><span>{{ p.name }}</span>
        </button>
      </nav>
      <ProfilePage :tab="profileTab" @notice="emit('notice', $event)"
    /></template>
    <template v-else-if="isGame"
      ><div class="mb-account-metrics">
        <button @click="router.push(profilePath('会员资料'))">
          <span>现金额度⌄</span><b>{{ store.balance.toFixed(2) }}</b></button
        ><button @click="router.push('/orders')">
          <span>未结金额⌄</span><b>{{ pending.toFixed(2) }}</b></button
        ><button @click="pausedOpen = true">
          <span>停押任务⌄</span
          ><b class="mb-red">{{
            store.tasks.filter((t) => t.status === "已停押").length
          }}</b></button
        ><button @click="router.push('/settled')">
          <span>今日输赢⌄</span><b>{{ profit.toFixed(2) }}</b>
        </button>
      </div>
      <section class="mb-draw-summary" aria-label="开奖结果">
        <div class="mb-result-line" v-if="latest">
          <span class="mb-period">{{ latest.period }}<small>期</small></span>
          <div class="mb-result-equation">
            <template v-for="(n, i) in latest.nums" :key="i"
              ><span v-if="i" class="mb-equation-sign">+</span
              ><b
                :class="['mb-ball-red', 'mb-ball-green', 'mb-ball-blue'][i]"
                >{{ n }}</b
              ></template
            ><span class="mb-equation-sign">=</span
            ><b class="mb-sum-ball">{{ latest.sum }}</b>
          </div>
          <span class="mb-result-label"
            >{{ latest.sum >= 14 ? "大" : "小"
            }}{{ latest.sum % 2 ? "单" : "双" }} {{ pcShape }}</span
          ><button
            class="mb-result-history"
            aria-label="查看开奖结果"
            @click="router.push({ path: '/results', query: { game } })"
          >
            <ChevronDown :size="16" />
          </button>
        </div>
        <div v-else class="mb-result-line">
          <span>暂无开奖结果</span
          ><button aria-label="刷新开奖" @click="refresh()">
            <RefreshCw :size="15" />
          </button>
        </div>
      </section>
      <template v-if="board && game !== '加拿大PC28'"
        ><button class="mb-chat-return" @click="board = false">
          返回聊天版 <ChevronRight :size="14" /></button
        ><MobileGameBoard
          :game="game"
          :play="play"
          @notice="emit('notice', $event)"
          @detail="emit('detail', $event)"
      /></template>
      <GameRoom
        v-else
        :key="game"
        :game="game"
        :initial-board="board"
        @presets="emit('modal', '快捷金额')"
        @board="board = true"
        @notice="emit('notice', $event)"
      />
    </template>
    <DrawOverview
      v-else-if="isResults"
      :key="String(route.query.game || '')"
      :game="drawHistory ? String(route.query.game) : undefined"
      mobile
    />
    <main v-else class="mb-secondary-content">
      <nav v-if="isOrders" class="mb-personal-tabs" aria-label="投注记录">
        <button
          v-for="item in [
            { path: '/orders', name: '未结明细' },
            { path: '/settled', name: '今日已结' },
          ]"
          :key="item.path"
          :class="{ active: route.path === item.path }"
          @click="
            router.push({
              path: item.path,
              query: { layout: 'mobile', from: route.query.from },
            })
          "
        >
          {{ item.name }}
        </button>
      </nav>
      <OrdersPage
        v-if="isOrders"
        :settled="route.path === '/settled'"
        @notice="emit('notice', $event)"
        @detail="emit('detail', $event)"
      /><ReportsPage v-else-if="isReports" /><RulesPage
        v-else-if="route.path === '/rules'"
        mobile
        :game="game"
      />
      <section v-else class="mb-announcements">
        <h2>系统公告</h2>
        <p v-if="!store.notices.length">暂无已发布公告</p>
        <article v-for="a in store.notices" :key="a.id">
          <h3>{{ a.title }}</h3>
          <small>{{ a.published }}</small>
          <p>{{ a.body }}</p>
        </article>
        <button @click="router.push('/home')">返回主页</button>
      </section>
    </main>
    <MobileTabs v-if="withTabs" />
    <div v-if="drawer" class="mb-drawer-overlay" @click.self="drawer = false">
      <aside class="mb-drawer">
        <header>
          账号: {{ account }}<br />总余额: {{ store.balance.toFixed(2) }}
        </header>
        <nav>
          <button v-for="n in menu" :key="n.path" @click="navigate(n.path)">
            <span
              class="mb-drawer-icon"
              :style="{ color: n.color, borderColor: n.color }"
              ><component :is="n.icon" :size="23" /></span
            >{{ n.name }}
          </button>
        </nav>
        <footer>
          <button aria-label="刷新数据" @click="refresh()">
            <RefreshCw :size="40" /></button
          ><strong>{{ store.branding.name }}</strong>
        </footer>
      </aside>
    </div>
    <div
      class="modal-backdrop"
      v-if="pausedOpen"
      @click.self="pausedOpen = false"
    >
      <section class="modal" role="dialog" aria-label="停押任务">
        <header>
          <h2>停押任务</h2>
          <button @click="pausedOpen = false">关闭</button>
        </header>
        <div class="modal-body">
          <p v-if="!store.tasks.some((t) => t.status === '已停押')">
            暂无已停押的追单任务。
          </p>
          <div
            v-for="task in store.tasks.filter((t) => t.status === '已停押')"
            :key="task.id"
            class="sort-row"
          >
            <span
              >{{ task.game }} · {{ task.tag }} · 剩 {{ task.periods }} 期</span
            >
            <button
              class="text-button"
              @click="
                pausedOpen = false;
                board = true;
                router.push({
                  path: gamePath(task.game, '快译'),
                  query: { tab: '停押注单' },
                });
              "
            >
              查看任务
            </button>
          </div>
        </div>
      </section>
    </div>
    <div
      v-if="gamePicker"
      class="mb-sheet-overlay"
      @click.self="gamePicker = false"
    >
      <section class="mb-game-picker">
        <h3>选择游戏</h3>
        <button v-for="g in availableGames" :key="g" @click="chooseGame(g)">
          {{ g }}<ChevronRight :size="16" /></button
        ><button class="mb-picker-cancel" @click="gamePicker = false">
          取消
        </button>
      </section>
    </div>
  </div>
</template>
