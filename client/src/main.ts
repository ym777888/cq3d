import { createApp, watch } from "vue";
import { createRouter, createWebHashHistory } from "vue-router";
import { platformSession, syncGameAccess, syncMember, member } from "./session";
import { availableGames, store, updatePlatformTitle } from "./store";
import { noticeDue } from "./home-notice";
import App from "./App.vue";
import { games, pcPlays, threePlays, profilePages } from "./catalog";
import "./style.css";
import "./reference.css";
import "./mobile.css";
/** 各业务页使用明确地址；共享外壳由 App 依据路由组合独立业务组件。 */
const empty = { render: () => null };
const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    {
      path: "/",
      redirect: () =>
        window.matchMedia("(max-width: 700px)").matches
          ? "/home"
          : "/game/pc28/main",
    },
    { path: "/agreement", redirect: "/" },
    { path: "/game", redirect: "/game/pc28/main" },
    { path: "/game/:gameId/:playId", component: empty },
    { path: "/profile", redirect: "/profile/info" },
    // 头像选择是个人中心的独立子页，不参与六个资料页签的校验。
    { path: "/profile/avatar", component: empty },
    { path: "/profile/:tab", component: empty },
    ...[
      "/home",
      "/mobile/profile",
      "/PersonalReport",
      "/mobile/service",
      "/mobile/deposit",
      "/mobile/withdraw",
      "/login",
      "/register",
      "/recover",
      "/agent/login",
      "/agent",

      "/orders",
      "/settled",
      "/results",
      "/rules",
      "/announcements",
    ].map((path) => ({ path, component: empty })),
    { path: "/reports/:date?", component: empty },
    { path: "/:pathMatch(.*)*", redirect: "/game/pc28/main" },
  ],
  scrollBehavior: () => ({ top: 0 }),
});
watch(() => store.branding.name, updatePlatformTitle, { immediate: true });
// 不信任浏览器中的旧版登录标记。代理端与会员端使用不同角色的服务端会话。
router.beforeEach(async (to, from) => {
  // 直接打开登录地址也复用浏览器会话。鉴权失败重定向时不再尝试恢复，避免接口异常导致循环。
  if (to.path === "/login" && !to.redirectedFrom && to.query.changed !== "1") {
    try {
      const login = await platformSession("member");
      if (login) {
        await syncMember();
        if (member.value === login) return { path: "/", replace: true };
      }
    } catch {
      // 网络不可用时仍允许显示登录表单，不撤销浏览器中的会话。
    }
    return true;
  }
  if (["/login", "/register", "/recover", "/agent/login"].includes(to.path)) {
    void platformSession(to.path === "/agent/login" ? "agent" : "member").catch(
      () => {},
    );
    return true;
  }
  if (to.path === "/agent") {
    try {
      if (await platformSession("agent")) return true;
    } catch {}
    return "/agent/login";
  }
  try {
    if (!member.value) await syncMember();
    else if ((await syncGameAccess()) !== member.value) {
      member.value = "";
      return "/login";
    } else if (
      to.path === "/home" &&
      from.path !== "/home" &&
      !["/login", "/register"].includes(from.path) &&
      noticeDue()
    ) {
      // 路由返回首页时刷新公告，避免把已撤下的旧内容再次弹出。首次载入和登录已同步。
      await syncMember().catch(() => {
        // 会话已验证，公告刷新失败时允许进入首页，但不展示可能已撤下的缓存。
        store.notices = [];
      });
    }
  } catch {
    return "/login";
  }
  // 旧收藏和历史链接不能重新打开已停用彩种的开奖页。
  if (
    to.path === "/results" &&
    to.query.game &&
    !availableGames.value.includes(String(to.query.game))
  ) {
    return {
      path: "/results",
      query: { layout: to.query.layout },
      replace: true,
    };
  }
  if (to.params.gameId) {
    const game = games.find((g) => g.id === to.params.gameId);
    if (!game || !availableGames.value.includes(game.name)) return "/home";
    const list = game.id === "pc28" ? pcPlays : threePlays;
    if (!list.some((p) => p.id === to.params.playId))
      return `/game/${game.id}/${list[0].id}`;
  }
  if (to.params.tab && !profilePages.some((p) => p.id === to.params.tab))
    return { path: "/profile/info", query: to.query, replace: true };
  return true;
});
// 等待异步鉴权，避免直接访问代理地址时闪现会员页面。
const app = createApp(App).use(router);
router.isReady().then(() => app.mount("#app"));
