<script setup lang="ts">
/** 聊天页内的会员查询窗口。复用页面组件，内部筛选和下钻只操作本次弹窗的内存历史。 */
import {
  computed,
  onBeforeUnmount,
  onMounted,
  provide,
  ref,
  shallowReactive,
  watch,
} from "vue";
import {
  createMemoryHistory,
  createRouter,
  routeLocationKey,
  routerKey,
} from "vue-router";
import { ChevronLeft, X } from "lucide-vue-next";
import { profilePages } from "../catalog";
import { store, type Order } from "../store";
import ProfilePage from "./ProfilePage.vue";
import AvatarPage from "./AvatarPage.vue";
import OrdersPage from "./OrdersPage.vue";
import OrderReceipt from "./OrderReceipt.vue";
import OrderTabs from "./OrderTabs.vue";
import TaskTable from "./TaskTable.vue";
import DrawOverview from "./DrawOverview.vue";
import ResultsPage from "./ResultsPage.vue";
import ReportsPage from "./ReportsPage.vue";
import PersonalReport from "./PersonalReport.vue";
import RulesPage from "./RulesPage.vue";
import AnnouncementsPage from "./AnnouncementsPage.vue";

const props = defineProps<{ path: string; game: string; mobile?: boolean }>();
const emit = defineEmits<{ close: [] }>();
const dialog = ref<HTMLDialogElement>(),
  content = ref<HTMLElement>(),
  detail = ref<Order | null>(null),
  notice = ref("");
// 只覆盖子组件的 useRouter / useRoute，外层房间路由、历史记录及 WebSocket 订阅保持不变。
const history = createMemoryHistory();
const router = createRouter({
  history,
  routes: [
    { path: "/orders", component: OrdersPage },
    { path: "/settled", component: OrdersPage },
    { path: "/profile/:tab", component: ProfilePage },
    { path: "/tasks", component: TaskTable },
    { path: "/results", component: DrawOverview },
    { path: "/reports/:date?", component: ReportsPage },
    { path: "/PersonalReport", component: PersonalReport },
    { path: "/rules", component: RulesPage },
    { path: "/announcements", component: AnnouncementsPage },
  ],
});
const route = shallowReactive({ ...router.currentRoute.value });
Object.assign(route, router.resolve(props.path));
provide(routerKey, router);
provide(routeLocationKey, route);
router.afterEach((to) => Object.assign(route, to));
const tab = computed(
  () => profilePages.find((p) => p.id === route.params.tab)?.name,
);
const orders = computed(() => ["/orders", "/settled"].includes(route.path));
const title = computed(() => {
  if (detail.value) return "订单详情";
  if (orders.value) return "投注记录";
  if (route.path === "/profile/avatar") return "设置头像";
  if (tab.value) return tab.value;
  if (route.path === "/tasks") return "停押任务";
  if (route.path === "/results") return props.mobile ? "开奖记录" : "开奖结果";
  if (route.path === "/rules") return "游戏规则";
  if (route.path === "/announcements") return "系统公告";
  return route.path === "/PersonalReport" ? "个人报表" : "报表查询";
});
/** Esc 先退出小票，返回之前的列表与筛选。 */
function cancel(event: Event) {
  event.preventDefault();
  if (!detail.value) return emit("close");
  detail.value = null;
}
let timer: ReturnType<typeof setTimeout>;
/** 原生弹窗覆盖外层提示，操作结果显示在本窗内。 */
function notify(message: string) {
  notice.value = message;
  clearTimeout(timer);
  timer = setTimeout(() => (notice.value = ""), 3500);
}
watch(
  () => route.fullPath,
  () => {
    if (content.value) content.value.scrollTop = 0;
  },
);
onMounted(() => {
  void router.replace(props.path);
  dialog.value?.showModal();
});
onBeforeUnmount(() => {
  clearTimeout(timer);
  history.destroy();
  dialog.value?.close();
});
</script>
<template>
  <dialog
    ref="dialog"
    class="room-pages"
    :class="{
      compact:
        detail ||
        tab ||
        route.path === '/profile/avatar' ||
        (mobile && route.path === '/results'),
    }"
    aria-labelledby="room-page-title"
    @click.self="emit('close')"
    @cancel="cancel"
  >
    <section>
      <header>
        <button v-if="detail" aria-label="返回订单列表" @click="detail = null">
          <ChevronLeft />
        </button>
        <button
          v-else-if="route.path === '/profile/avatar'"
          aria-label="返回会员资料"
          @click="router.replace('/profile/info')"
        >
          <ChevronLeft />
        </button>
        <strong id="room-page-title">{{ title }}</strong>
        <button aria-label="关闭弹窗" autofocus @click="emit('close')">
          <X :size="20" />
        </button>
      </header>
      <div v-if="notice" role="status">{{ notice }}</div>
      <div v-show="!detail" ref="content" class="page-content">
        <template v-if="orders">
          <OrderTabs />
          <OrdersPage
            :settled="route.path === '/settled'"
            @notice="notify"
            @detail="detail = $event"
          />
        </template>
        <AvatarPage
          v-else-if="route.path === '/profile/avatar'"
          mobile
          @notice="notify"
          @back="router.replace('/profile/info')"
        />
        <ProfilePage v-else-if="tab" :tab="tab" @notice="notify" />
        <TaskTable
          v-else-if="route.path === '/tasks'"
          :tasks="store.tasks.filter((t) => t.status === '已停押')"
          empty-text="暂无已停押的追单任务。"
        />
        <ResultsPage
          v-else-if="route.path === '/results' && !mobile && route.query.game"
          :game="String(route.query.game)"
        />
        <DrawOverview
          v-else-if="route.path === '/results'"
          :mobile="mobile"
          :game="mobile ? game : undefined"
        />
        <RulesPage v-else-if="route.path === '/rules'" :game="game" mobile />
        <AnnouncementsPage v-else-if="route.path === '/announcements'" />
        <PersonalReport v-else-if="route.path === '/PersonalReport'" embedded />
        <ReportsPage v-else />
      </div>
      <div v-if="detail" class="modal-body">
        <OrderReceipt :detail="detail" @notice="notify" />
      </div>
    </section>
  </dialog>
</template>
<style scoped>
.room-pages {
  width: min(95vw, 1080px);
  border: 0;
  border-radius: 10px;
  background: #fff;
  color: inherit;
  margin: auto;
  padding: 0;
  max-width: 96vw;
  box-shadow: 0 12px 40px #0003;
}
.room-pages.compact {
  width: min(94vw, 560px);
}
.room-pages::backdrop {
  background: #0007;
}
.room-pages > section {
  display: flex;
  flex-direction: column;
  max-height: 86dvh;
  min-width: 0;
}
header {
  display: flex;
  flex: none;
  align-items: center;
  padding-left: 16px;
  background: linear-gradient(100deg, #bc1908, #920f03);
  color: white;
  font-size: 16px;
}
header button {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  background: none;
  color: inherit;
  border: 0;
  cursor: pointer;
}
header button:first-child {
  margin-left: -12px;
}
header button:last-child {
  margin-left: auto;
}
[role="status"] {
  padding: 8px 12px;
  background: #fff2ed;
  color: #a61c11;
}
.page-content,
.modal-body {
  overflow: auto;
  overscroll-behavior: contain;
  min-height: 0;
}
.page-content :deep(.panel) {
  min-width: 0;
  margin: 0;
}
.page-content :deep(.personal-report) {
  min-height: 0;
}
.page-content :deep(.reference-profile > .subtabs) {
  flex-wrap: wrap;
}
.page-content :deep(.mb-personal-tabs button.active) {
  color: #b21c0b;
  border-bottom-color: currentColor;
}
.page-content :deep(.table-scroll) {
  overflow: auto;
}
</style>
