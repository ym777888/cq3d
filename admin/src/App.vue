<script setup>
/** 运营管理台。筛选、详情、受限编辑和操作日志统一按模块定义渲染。 */
import {
  defineAsyncComponent,
  onBeforeUnmount,
  computed,
  ref,
  watch,
} from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import { Search, Fold, Expand, Plus, Download } from "@element-plus/icons-vue";
import { richPreview } from "./rich-text";
import { pages, labels } from "./pages";
import { newGameDraft, parseDrawUrl, stats, memberRows, dateOf } from "./model";
import { operatorApi } from "./operator";
import { normalizeSchedule, scheduleFor, schedules } from "./schedule";
import GameHours from "./GameHours.vue";
import DrawPreview from "./DrawPreview.vue";
import PcRuleEditor from "./PcRuleEditor.vue";
import LotteryService from "./LotteryService.vue";
import GameMonitor from "./GameMonitor.vue";
import Rooms from "./Rooms.vue";
import Parameters from "./Parameters.vue";
import PaymentChannels from "./PaymentChannels.vue";
import FundReview from "./FundReview.vue";
import Agents from "./Agents.vue";
import Overview from "./Overview.vue";
const props = defineProps({
  platformName: String,
  operator: { type: String, required: true },
});
defineEmits(["logout", "rename"]);
const ruleEditor = ref();
const GameRulesEditor = defineAsyncComponent(
  () => import("./GameRulesEditor.vue"),
);
const RichTextEditor = defineAsyncComponent(
  () => import("./RichTextEditor.vue"),
);
const noticeEditor = ref(null);
const rulesGame = ref(null);
const db = ref(null),
  error = ref(""),
  saving = ref(false);
const games = computed(() => db.value?.games.map((r) => r.game) || []);
let request = 0;
/** 只使用管理员会话返回的数据，加载失败时保留重试入口。 */
async function load() {
  const seq = ++request;
  error.value = "";
  try {
    const next = await operatorApi("operations");
    for (const g of next.games) {
      try {
        g.officialDrawUrl = parseDrawUrl(g.officialDrawUrl);
      } catch {
        g.officialDrawUrl = null;
      }
    }
    if (seq === request) {
      db.value = next;
      if (page.value === "games") void syncCycles();
    }
  } catch (e) {
    if (seq === request) {
      db.value = null;
      error.value = e.message;
    }
  }
}
const now = ref(Date.now()),
  cycles = ref({});
let offset = 0,
  pollId = 0;
/** 只轮询五个轻量状态，避免重复加载注单和流水。 */
async function syncCycles() {
  const id = ++pollId;
  try {
    const data = await operatorApi("cycles");
    if (id === pollId) {
      cycles.value = data.cycles;
      offset = data.now - Date.now();
    }
  } catch {
    if (id === pollId) cycles.value = {};
  }
}
const polling = setInterval(() => {
  if (page.value === "games" && !document.hidden) void syncCycles();
}, 2000);
onBeforeUnmount(() => clearInterval(polling));
function cycleText(id) {
  const c = cycles.value[id];
  if (!c) return "—";
  const left = c.deadline
    ? Math.max(0, Math.ceil((c.deadline - now.value - offset) / 1000))
    : 0;
  return [c.period, c.phase, left ? left + " 秒" : ""]
    .filter(Boolean)
    .join(" · ");
}
const timer = setInterval(() => {
  if (page.value === "games") now.value = Date.now();
}, 1000);
onBeforeUnmount(() => clearInterval(timer));
const page = ref("home"),
  collapsed = ref(innerWidth < 900),
  q = ref(""),
  game = ref(""),
  category = ref(""),
  status = ref(""),
  dates = ref([]),
  current = ref(1);
// 旧服务没有广告隔离能力，升级前只允许保存首页公告。
const noticeCategories = computed(
  () => db.value?.noticeCategories ?? { home: "首页公告" },
);
const config = computed(() => pages[page.value]);
const columns = computed(() =>
  (page.value === "home" ? pages.orders : config.value)[2].split(" "),
);
const fields = computed(
  () => config.value[3]?.split(" ").filter(Boolean) || [],
);
const ledgerMember = ref(""),
  amountChange = ref("");
/** 流水编号与注单编号分开标注，避免把人工调账当成订单。 */
function label(k) {
  if (page.value === "notices" && k === "id") return "公告编号";
  if (page.value === "games" && k === "id") return "彩种编码";
  return page.value === "ledger"
    ? { id: "流水编号", balance: "变动后余额" }[k] || labels[k]
    : labels[k];
}
/** 保留单独的正负号供输入，拒绝小数粘贴，避免截断后误调账。 */
function enterAmount(value) {
  if (/^[+-]?(?:[1-9]\d{0,12})?$/.test(value)) amountChange.value = value;
}
/** 按分预览余额，提交的仅为有符号整数变动值。 */
const previewCents = computed(() => {
  const delta = Number(amountChange.value);
  return delta ? Math.round(draft.value.balance * 100) + delta * 100 : null;
});
let openRequest = 0;
const dialog = ref(false),
  mode = ref(""),
  draft = ref({}),
  reason = ref("");
/** 切换模块时清除上个列表的过滤条件。 */
function reset() {
  q.value = game.value = status.value = category.value = "";
  dates.value = [];
  ledgerMember.value = "";
  current.value = 1;
}
const compact = window.matchMedia("(max-width:899px)");
// 小屏让会员操作列随表格滚动，避免遮住左侧账号。
const compactTable = ref(compact.matches);
function resize(e) {
  compactTable.value = e.matches;
  collapsed.value = e.matches;
}
compact.addEventListener("change", resize);
onBeforeUnmount(() => {
  ++openRequest;
  compact.removeEventListener("change", resize);
  window.removeEventListener("hashchange", navigate);
});
/** 从会员行直达该账号的精确流水筛选，支持刷新和返回。 */
function locationForLedger(member) {
  window.location.hash = "ledger?member=" + encodeURIComponent(member);
}
function navigate() {
  ++openRequest;
  now.value = Date.now();
  const [module, query] = location.hash.slice(1).split("?");
  page.value = Object.hasOwn(pages, module) ? module : "home";
  reset();
  if (page.value === "ledger")
    ledgerMember.value = new URLSearchParams(query).get("member") || "";
  if (
    ![
      "agents",
      "rooms",
      "monitor",
      "lottery",
      "funds",
      "payments",
      "parameters",
    ].includes(page.value)
  )
    void load();
  dialog.value = false;
  if (innerWidth < 900) collapsed.value = true;
}
navigate();
window.addEventListener("hashchange", navigate);
// 识别已接入的名称时回填参考日程，保留管理员主动设置的自定义窗口。
watch(
  () => draft.value.game,
  (name) => {
    if (
      mode.value !== "新增彩种" ||
      !draft.value.schedule ||
      draft.value.schedule.mode === "custom"
    )
      return;
    const title = name?.trim();
    if (title === "重庆时时彩") {
      draft.value.schedule = scheduleFor(title);
      draft.value.cycleSeconds = schedules[title].cycle;
      draft.value.collection = { ...schedules[title].collection };
    } else if (draft.value.schedule.mode === "reference") {
      draft.value.schedule = newGameDraft().schedule;
      draft.value.collection = newGameDraft().collection;
      draft.value.cycleSeconds = newGameDraft().cycleSeconds;
    }
  },
);
watch(
  [q, game, category, status, dates, ledgerMember],
  () => (current.value = 1),
);
const inRange = (r) =>
  !dates.value?.length ||
  (r.date >= dates.value[0] && r.date <= dates.value[1]);
const rows = computed(() => {
  const data = db.value;
  if (!data) return [];
  if (page.value === "home") return data.orders.slice(0, 6);
  let list = data[page.value] || [];
  if (page.value === "reports")
    list = games.value.map((game) => ({
      game,
      ...stats(data.orders.filter((o) => o.game === game && inRange(o))),
    }));
  if (page.value === "members") list = memberRows(data);
  if (page.value === "games")
    list = list.map((g) => ({ ...g, phase: cycleText(g.id) }));
  if (page.value === "draws")
    list = list.map((r) => ({
      ...r,
      total: r.code ? [...r.code].reduce((s, n) => s + Number(n), 0) : "—",
    }));
  return list.filter(
    (r) =>
      (!ledgerMember.value || r.member === ledgerMember.value) &&
      (!game.value || r.game === game.value) &&
      (!category.value || (r.category ?? "home") === category.value) &&
      (!status.value || r.status === status.value) &&
      (!r.date || inRange(r)) &&
      Object.values(r)
        .join(" ")
        .toLowerCase()
        .includes(q.value.trim().toLowerCase()),
  );
});
const visible = computed(() =>
  rows.value.slice((current.value - 1) * 10, current.value * 10),
);
const money = [
  "priorBalance",
  "today",
  "totalNet",
  "balance",
  "change",
  "amount",
  "net",
  "pending",
  "prize",
  "limit",
];
function show(k, v) {
  if (k === "category") return noticeCategories.value[v ?? "home"] ?? "—";
  if (page.value === "notices" && k === "body") return richPreview(v);
  if (k === "roundLimit") return v == null ? "沿用全局" : v + " 元";
  if (v == null) return "—";
  if (k === "ageDays") return v + " 天";
  return money.includes(k)
    ? v.toLocaleString("zh-CN", { minimumFractionDigits: 2 })
    : v || v === 0
      ? v
      : "—";
}
// 单次只提交一个主单，避免重复操作。
const settlingBatch = ref(null);
/** 确认范围取完整主单，不受列表分页和筛选影响。 */
async function settleOrder(row) {
  if (settlingBatch.value != null) return;
  const pending = db.value.orders.filter(
    (item) => item.batch === row.batch && item.state === "pending",
  );
  const total = pending.reduce(
    (sum, item) => sum + Math.round(item.amount * 100),
    0,
  );
  try {
    await ElMessageBox.confirm(
      row.game +
        " 第" +
        row.period +
        "期，主单 M" +
        row.batch +
        " 共 " +
        pending.length +
        " 笔未结注单，合计 " +
        (total / 100).toFixed(2) +
        " 元。确认按该期正式开奖号码和成交赔率结算？已结算及撤销明细将跳过。",
      "手动结算",
      {
        confirmButtonText: "确认结算",
        cancelButtonText: "取消",
        type: "warning",
      },
    );
  } catch {
    return;
  }
  settlingBatch.value = row.batch;
  try {
    const result = await operatorApi("manualSettlement", { orderId: row.id });
    if (result.state === "done") ElMessage.success(result.message);
    else if (result.state === "pending") ElMessage.warning(result.message);
    else ElMessage.error(result.message);
  } catch (e) {
    ElMessage.error(e.status ? e.message : "未收到回执，请刷新核对结算结果");
  } finally {
    await load();
    settlingBatch.value = null;
  }
}
/** 仅展示当前行可执行的状态操作。 */
function action(r) {
  if (!["games", "notices"].includes(page.value)) return "";
  if (page.value === "notices") return r.status === "草稿" ? "发布" : "撤回";
  return config.value[4]?.find((s) => s !== r.status) || "";
}
/** 只在编辑彩种时按需获取完整接口，避免较晚返回的请求覆盖新选中的彩种。 */
async function open(type, row) {
  const request = ++openRequest;
  const next = row
    ? JSON.parse(JSON.stringify(row))
    : type === "新增彩种"
      ? newGameDraft()
      : { title: "", body: "", date: dateOf(), status: "草稿" };
  if (page.value === "notices") next.category ??= category.value || "home";
  if (type === "编辑" && page.value === "games") {
    try {
      const apis = await operatorApi("editDrawApis", { game: row.id });
      if (request !== openRequest) return;
      Object.assign(next, apis);
    } catch (e) {
      if (request === openRequest) ElMessage.error(e.message);
      return;
    }
  }
  if (type === "设置限注") next.limitInput = next.roundLimit ?? "";
  mode.value = type;
  amountChange.value = "";
  reason.value = "";
  draft.value = next;
  dialog.value = true;
}
/** 弹窗退出后释放包含完整接口的临时表单。 */
function clearGameDraft() {
  if (!dialog.value && "latestDrawApi" in draft.value) draft.value = {};
}
const verb = (s) =>
  ({ 正常: "解冻", 已停押: "停押", 进行中: "恢复", 可见: "恢复显示" })[s] || s;
const editing = computed(() =>
  ["编辑", "新增彩种", "新增公告", "录入开奖"].includes(mode.value),
);
/** 请求成功后重新读取服务端快照，失败时保留编辑内容。 */
async function save() {
  if (saving.value) return;
  const section = page.value,
    row = { ...draft.value };
  if (section === "members" && mode.value === "设置限注") {
    saving.value = true;
    try {
      await operatorApi("setMemberRoundLimit", {
        member: row.member,
        previous: row.roundLimit,
        value: row.limitInput,
      });
      dialog.value = false;
      ElMessage.success(
        row.limitInput.trim() ? "会员每轮限注已保存" : "已恢复全局限注",
      );
    } catch (e) {
      if (e.status === 409) dialog.value = false;
      ElMessage.error(e.message);
    } finally {
      await load();
      saving.value = false;
    }
    return;
  }
  if (section === "members" && mode.value === "修改余额") {
    if (previewCents.value === null)
      return ElMessage.warning("请输入非零整数，最多 13 位");
    if (previewCents.value < 0) return ElMessage.warning("可用余额不足");
    if (!reason.value.trim()) return ElMessage.warning("请填写调账原因");
    saving.value = true;
    try {
      await operatorApi("adjustBalance", {
        member: row.member,
        revision: row.revision,
        delta: amountChange.value,
        reason: reason.value.trim(),
      });
      dialog.value = false;
      ElMessage.success("余额已修改，已生成流水");
    } catch (e) {
      if (e.status === 409) dialog.value = false;
      ElMessage.error(e.message);
    } finally {
      await load();
      saving.value = false;
    }
    return;
  }
  if (!["games", "notices"].includes(section)) return;
  saving.value = true;
  try {
    const create = mode.value === "新增彩种";
    if (section === "games") {
      if (create) {
        row.game = row.game.trim();
        if (!row.game) return ElMessage.warning("请填写彩种名称");
        if (db.value.games.some((g) => g.game === row.game))
          return ElMessage.warning("彩种名称已存在");
      }
      if (
        !Number.isInteger(row.cycleSeconds) ||
        !Number.isInteger(row.seconds) ||
        row.cycleSeconds < row.seconds + 5
      )
        return ElMessage.warning("每期时长需比提前封盘至少多 5 秒");
      // 通用编辑与启停不回写列表快照中的规则。
      delete row.calculationRules;
      delete row.bettingRules;
      row.schedule = normalizeSchedule(row.game, row.schedule);
      row.officialDrawUrl = parseDrawUrl(row.officialDrawUrl);
    } else {
      if (editing.value) {
        if (!noticeEditor.value) return ElMessage.warning("正文编辑器加载中");
        if (noticeEditor.value.uploading)
          return ElMessage.warning("请等待图片上传完成");
        if (noticeEditor.value.length > 16000)
          return ElMessage.warning("公告正文不能超过 16000 字");
        row.body = noticeEditor.value.read();
      }
      if (!row.title?.trim() || !row.body?.trim())
        return ElMessage.warning("请填写公告标题和正文");
    }
    if (!editing.value) {
      if (!reason.value.trim()) return ElMessage.warning("请填写操作原因");
      row.status = config.value[4].find((s) => s !== row.status);
    }
    await operatorApi("configure", {
      section,
      row,
      reason: reason.value,
      create,
    });
    if (create) {
      reset();
      q.value = row.game;
    }
    dialog.value = false;
    await load();
    ElMessage.success(create ? "彩种已新增，默认停用" : "已保存");
  } catch (e) {
    ElMessage.error(e.message);
  } finally {
    saving.value = false;
  }
}
/** 仅导出当前报表筛选结果，字段为预设彩种名和数值。 */
function download() {
  const csv = [
    columns.value.map((k) => labels[k]),
    ...rows.value.map((r) => columns.value.map((k) => r[k])),
  ]
    .map((r) => r.join(","))
    .join("\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob(["\ufeff" + csv], { type: "text/csv" }),
  );
  a.download = "彩种统计.csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
const ranges = {
  seconds: [0, 86400, 0],
  cycleSeconds: [10, 86400, 0],
  odds: [0.001, 100000, 3],
  limit: [1, 100000, 2],
  rebate: [0, 100, 2],
};
</script>
<template>
  <div class="shell" :class="{ collapsed }">
    <aside>
      <div class="brand">
        <img src="/game-icon.png?v=lotto7" width="32" height="32" alt="" /><span
          :title="platformName"
          >{{ platformName }}</span
        >
      </div>
      <template v-for="([title, icon], id) in pages" :key="id"
        ><small v-if="['members', 'games', 'notices'].includes(id)">{{
          { members: "业务管理", games: "彩种运营", notices: "内容与审计" }[id]
        }}</small
        ><a :href="'#' + id" :title="title" :class="{ active: id === page }"
          ><el-icon><component :is="icon" /></el-icon
          ><span>{{ title }}</span></a
        ></template
      >
    </aside>
    <main>
      <header>
        <el-button
          text
          :icon="collapsed ? Expand : Fold"
          aria-label="切换菜单"
          @click="collapsed = !collapsed"
        /><span
          >管理中心　 /　 <b>{{ config[0] }}</b></span
        >
        <div class="spacer" />

        <div class="avatar">管</div>
        <b class="operator-name">{{ props.operator }}</b>
        <el-button link type="primary" @click="$emit('logout')"
          >退出登录</el-button
        >
      </header>
      <article>
        <GameMonitor v-if="page === 'monitor'" />
        <LotteryService v-else-if="page === 'lottery'" />
        <Parameters
          v-else-if="page === 'parameters'"
          @rename="$emit('rename', $event)"
        />
        <PaymentChannels v-else-if="page === 'payments'" />
        <FundReview v-else-if="page === 'funds'" />
        <Agents v-else-if="page === 'agents'" />
        <Rooms v-else-if="page === 'rooms'" />
        <section v-else-if="error">
          {{ error }} <el-button @click="load">重试</el-button>
        </section>
        <component
          v-else-if="db"
          :is="page === 'home' ? Overview : 'section'"
          :db="db"
          @go="(id) => (location.hash = id)"
        >
          <template v-if="page !== 'home'">
            <div class="row">
              <h2>{{ config[0] }}</h2>
              <el-button
                v-if="page === 'games'"
                type="primary"
                :icon="Plus"
                @click="open('新增彩种')"
                >新增彩种</el-button
              >
              <PcRuleEditor
                v-if="page === 'rules'"
                ref="ruleEditor"
                :games="db.games"
                :rules="db.rules"
                :filter-game="game"
                @saved="load"
              />
              <el-button
                v-if="page === 'notices'"
                type="primary"
                :icon="Plus"
                @click="open('新增公告')"
                >新增公告</el-button
              ><el-button
                v-if="page === 'reports'"
                type="primary"
                :icon="Download"
                @click="download"
                >导出 CSV</el-button
              >
            </div>
            <div class="filters">
              <el-select
                v-if="page === 'ledger'"
                v-model="ledgerMember"
                clearable
                filterable
                placeholder="全部会员"
              >
                <el-option
                  v-for="m in db.members"
                  :key="m.member"
                  :value="m.member"
                />
              </el-select>
              <el-input
                v-model="q"
                clearable
                :prefix-icon="Search"
                :placeholder="
                  page === 'members' ? '搜索会员或代理账号' : '搜索当前列表'
                "
              />
              <el-select
                v-if="columns.includes('game')"
                v-model="game"
                placeholder="全部彩种"
                clearable
                ><el-option v-for="v in games" :key="v" :value="v"
              /></el-select>
              <el-select
                v-if="page === 'notices'"
                v-model="category"
                placeholder="全部分类"
                clearable
              >
                <el-option
                  v-for="(name, code) in noticeCategories"
                  :key="code"
                  :label="name"
                  :value="code"
                />
              </el-select>
              <el-select
                v-if="config[4]"
                v-model="status"
                placeholder="全部状态"
                clearable
                ><el-option v-for="v in config[4]" :key="v" :value="v"
              /></el-select>
              <el-date-picker
                v-if="
                  columns.includes('date') ||
                  ['reports', 'orders', 'ledger'].includes(page)
                "
                v-model="dates"
                type="daterange"
                value-format="YYYY-MM-DD"
                start-placeholder="开始日期"
                end-placeholder="结束日期"
              />
              <el-button @click="reset">重置</el-button>
            </div>
          </template>
          <el-table :data="visible" :key="page" empty-text="暂无符合条件的记录">
            <el-table-column
              v-for="k in columns"
              :key="k"
              :label="label(k)"
              :prop="k"
              :min-width="
                {
                  member: page === 'members' ? 190 : 112,
                  agentLogin: 140,
                  game: 135,
                  officialDrawUrl: 215,
                  schedule: 230,
                  seconds: 145,
                  phase: 235,
                  cycleSeconds: 135,
                  content: 145,
                  time: 190,
                  action: 164,
                  body: 210,
                  status: 96,
                }[k] || 112
              "
              :align="money.includes(k) ? 'right' : 'left'"
              :show-overflow-tooltip="page !== 'members' || k !== 'member'"
            >
              <template #default="{ row }"
                ><GameHours
                  v-if="k === 'schedule'"
                  :cycle="cycles[row.id]"
                  :row="row"
                  :now="now"
                /><el-tag
                  v-else-if="k === 'status'"
                  effect="light"
                  :type="
                    [
                      '正常',
                      '启用',
                      '已发布',
                      '可见',
                      '已结算',
                      '已开奖',
                      '进行中',
                    ].includes(row[k])
                      ? 'success'
                      : ['待开奖', '未结算', '草稿'].includes(row[k])
                        ? 'warning'
                        : 'info'
                  "
                  >{{ row[k] }}</el-tag
                ><a
                  v-else-if="k === 'officialDrawUrl' && row[k]"
                  :href="row[k]"
                  class="draw-url"
                  target="_blank"
                  rel="noopener noreferrer"
                  >{{ row[k] }}</a
                ><template v-else>{{ show(k, row[k]) }}</template></template
              >
            </el-table-column>
            <el-table-column
              v-if="page !== 'reports'"
              label="操作"
              :fixed="page === 'members' && compactTable ? false : 'right'"
              :width="
                page === 'games'
                  ? 220
                  : page === 'members'
                    ? 270
                    : config[4]
                      ? 178
                      : 80
              "
              align="center"
              ><template #default="{ row }">
                <template v-if="page === 'members'">
                  <el-button link type="primary" @click="open('设置限注', row)"
                    >设置限注</el-button
                  >
                  <el-button link type="primary" @click="open('修改余额', row)"
                    >修改余额</el-button
                  >
                  <el-button
                    link
                    type="primary"
                    @click="locationForLedger(row.member)"
                    >流水</el-button
                  >
                </template>
                <el-button
                  v-if="page === 'rules'"
                  link
                  type="primary"
                  @click="ruleEditor.open(row)"
                  >编辑</el-button
                >
                <el-button
                  v-if="page === 'orders' && row.state === 'pending'"
                  link
                  type="primary"
                  :loading="settlingBatch === row.batch"
                  :disabled="settlingBatch != null"
                  @click="settleOrder(row)"
                  >手动结算</el-button
                >
                <el-button link type="primary" @click="open('详情', row)"
                  >详情</el-button
                >
                <el-button
                  v-if="page === 'games'"
                  link
                  type="primary"
                  @click="rulesGame = row"
                  >规则</el-button
                >
                <el-button
                  v-if="['games', 'notices'].includes(page)"
                  link
                  type="primary"
                  @click="open('编辑', row)"
                  >{{ page === "notices" ? "修改" : "编辑" }}</el-button
                >
                <el-button
                  v-if="action(row)"
                  link
                  :type="
                    ['冻结', '撤单', '停用', '已停押', '隐藏'].includes(
                      action(row),
                    )
                      ? 'danger'
                      : 'primary'
                  "
                  @click="open(verb(action(row)), row)"
                  >{{ verb(action(row)) }}</el-button
                ></template
              ></el-table-column
            >
          </el-table>
          <el-pagination
            v-if="page !== 'home'"
            v-model:current-page="current"
            layout="total, prev, pager, next"
            :total="rows.length"
            :pager-count="5"
          />
        </component>
      </article>
    </main>
    <GameRulesEditor
      v-if="rulesGame"
      :game="rulesGame"
      @closed="rulesGame = null"
      @saved="load"
    />
    <el-dialog
      v-model="dialog"
      @closed="clearGameDraft"
      :title="page === 'notices' && mode === '编辑' ? '修改公告' : mode"
      :width="
        page === 'notices'
          ? 'min(960px,94vw)'
          : page === 'games'
            ? 'min(560px,94vw)'
            : 'min(490px,94vw)'
      "
      :top="['games', 'notices'].includes(page) ? '4vh' : '15vh'"
      destroy-on-close
    >
      <template v-for="(v, k) in draft" :key="k"
        ><div
          v-if="
            labels[k] &&
            mode !== '新增彩种' &&
            (mode !== '设置限注' || k === 'member') &&
            (mode !== '修改余额' || ['member', 'balance'].includes(k)) &&
            (!editing || !fields.includes(k))
          "
          class="detail"
        >
          <span>{{ label(k) }}</span><GameHours
            v-if="k === 'schedule'"
            :cycle="cycles[draft.id]"
            :row="draft"
            :now="now"
            detailed
          /><RichTextEditor
            v-else-if="page === 'notices' && k === 'body'"
            readonly
            label="公告正文"
            class="notice-preview"
            :allow-images="draft.category === 'ad'"
            :initial="v"
          /><a
            v-else-if="k === 'officialDrawUrl' && v"
            class="draw-url"
            :href="v"
            target="_blank"
            rel="noopener noreferrer"
            >{{ v }}</a
          ><template v-else>{{ show(k, v) }}</template>
        </div></template
      >
      <DrawPreview
        v-if="page === 'games' && mode === '详情'"
        :key="draft.id"
        :row="draft"
      />
      <el-form v-if="mode !== '详情'" label-position="top">
        <template v-if="mode === '新增彩种'">
          <el-form-item label="彩种名称" required
            ><el-input
              v-model="draft.game"
              maxlength="48"
              placeholder="请输入唯一的彩种名称"
          /></el-form-item>
          <p>新增后默认停用。正式采集、客户端入口和投注结算需单独适配。</p>
        </template>
        <template v-if="mode === '设置限注'">
          <el-form-item label="每轮限注">
            <el-input
              v-model="draft.limitInput"
              clearable
              inputmode="decimal"
              placeholder="留空沿用全局，最多两位小数"
            >
              <template #append>元</template>
            </el-input>
          </el-form-item>
          <p>
            填写后优先使用该会员限额，可高于全局限注。每个彩种每期独立累计，已下注金额仍计入。清空后恢复全局设置。
          </p>
        </template>
        <template v-if="mode === '修改余额'">
          <el-form-item label="增减金额" required>
            <el-input
              :model-value="amountChange"
              @update:model-value="enterAmount"
              placeholder="正整数增加，负整数扣减"
            />
          </el-form-item>
          <div class="detail">
            <span>调整后余额</span>
            {{
              previewCents === null
                ? "—"
                : previewCents < 0
                  ? "可用余额不足"
                  : show("balance", previewCents / 100)
            }}
          </div>
        </template>
        <template v-if="editing"
          ><el-form-item v-for="k in fields" :key="k" :label="label(k)">
            <GameHours
              v-if="k === 'schedule'"
              :row="draft"
              :now="now"
              detailed
              editable
              @defaults="
                Object.assign(draft, {
                  cycleSeconds: $event.cycle,
                  seconds: $event.seconds,
                  ...($event.collection
                    ? { collection: { ...$event.collection } }
                    : {}),
                })
              "
              @change="draft.schedule = $event"
            />
            <el-input
              v-else-if="k === 'officialDrawUrl'"
              v-model="draft[k]"
              clearable
              placeholder="https://…（选填，留空可清除）"
            />
            <el-input
              v-else-if="k === 'latestDrawApi' || k === 'datedDrawApi'"
              v-model="draft[k]"
              type="textarea"
              autocomplete="off"
              :rows="3"
              :placeholder="
                k === 'datedDrawApi'
                  ? '填写日期查询地址，可用 {date} 或 {YYYY-MM-DD}'
                  : '填写完整接口地址，支持自定义路径和参数'
              "
            />
            <el-input-number
              v-else-if="ranges[k]"
              v-model="draft[k]"
              :min="ranges[k][0]"
              :max="ranges[k][1]"
              :precision="ranges[k][2]"
            />
            <template v-else-if="k === 'category'">
              <el-radio-group v-model="draft.category" aria-label="公告分类">
                <el-radio
                  v-for="(name, code) in noticeCategories"
                  :key="code"
                  :value="code"
                  >{{ name }}</el-radio
                >
              </el-radio-group>
            </template>
            <el-select v-else-if="k === 'api'" v-model="draft.api"
              ><el-option value="开通" /><el-option value="关闭"
            /></el-select>
            <template v-else-if="k === 'body'">
              <RichTextEditor
                :ref="(el) => (noticeEditor = el)"
                :key="draft.id ?? 'new'"
                class="notice-editor"
                :allow-images="draft.category === 'ad'"
                allow-source
                label="公告正文"
                :initial="draft.body"
              />
              <small class="notice-count"
                >{{ noticeEditor?.length ?? 0 }} / 16000</small
              >
            </template>
            <el-input
              v-else
              v-model="draft[k]"
              :maxlength="k === 'code' ? 3 : k === 'title' ? 100 : 2000"
            /> </el-form-item
        ></template>
        <template v-if="editing && page === 'games' && draft.collection">
          <el-form-item label="开奖号码位数"
            ><el-input-number
              v-model="draft.collection.digits"
              :min="1"
              :max="16"
              :precision="0"
              :disabled="!!draft.collection.type"
          /></el-form-item>
          <el-form-item label="开奖后延迟（秒）"
            ><el-input-number
              v-model="draft.collection.delay"
              :min="0"
              :max="3600"
              :precision="0"
          /></el-form-item>
          <el-form-item label="期号规则"
            ><el-select v-model="draft.collection.numbering"
              ><el-option label="连续期号" value="serial" /><el-option
                label="日期 + 三位序号"
                value="date3" /></el-select
          ></el-form-item>
          <el-form-item label="休市开始"
            ><el-input
              v-model="draft.collection.breakStart"
              type="time"
              step="1"
              clearable
          /></el-form-item>
          <el-form-item label="休市结束"
            ><el-input
              v-model="draft.collection.breakEnd"
              type="time"
              step="1"
              clearable
            /><small
              >无休市请同时留空。每日重编或休市需使用北京或台北时间的同日时段。</small
            ></el-form-item
          >
        </template>
        <el-form-item
          v-if="mode !== '设置限注'"
          :label="mode === '修改余额' ? '调账原因' : '操作备注'"
          :required="!editing"
          ><el-input
            v-model="reason"
            maxlength="200"
            :placeholder="
              editing ? '选填' : '请输入操作原因（必填）'
            " /></el-form-item
      ></el-form>
      <template #footer
        ><el-button @click="dialog = false">关闭</el-button
        ><el-button
          v-if="mode !== '详情'"
          type="primary"
          :loading="saving"
          @click="save"
          >确认{{
            editing || mode === "设置限注"
              ? "保存"
              : mode === "修改余额"
                ? "修改"
                : mode
          }}</el-button
        ></template
      >
    </el-dialog>
  </div>
</template>
