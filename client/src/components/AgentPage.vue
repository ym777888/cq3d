<script setup lang="ts">
/** 代理工作台仅消费本人范围的服务端汇总与明细，搜索和分页不改变归属。 */
import { ref, computed, onMounted, watch } from "vue";
import {
  Copy,
  LogOut,
  RefreshCw,
  Search,
  Users,
  ReceiptText,
  Wallet,
} from "lucide-vue-next";
import { store } from "../store";
import { api } from "../session";
interface MemberRow {
  login: string;
  spent: number;
  income: number;
  count: number;
  joined: string;
}
interface Entry {
  id: string;
  login: string;
  spent: number;
  income: number;
  rate: number;
  game: string;
  period: string;
  time: string;
}
interface Report {
  agent: { login: string; code: string; rate: number };
  users: MemberRow[];
  entries: Entry[];
}
const data = ref<Report>(),
  error = ref(""),
  busy = ref(false),
  tab = ref("我的会员"),
  query = ref(""),
  page = ref(1);
const money = (n: number) => (n / 100).toFixed(2);
const totals = computed(() =>
  data.value?.users.reduce(
    (acc, r) => ({
      spent: acc.spent + Number(r.spent),
    }),
    { spent: 0 },
  ),
);
const filtered = computed(
  () =>
    (tab.value === "我的会员"
      ? data.value?.users
      : data.value?.entries
    )?.filter((r) =>
      r.login.toLowerCase().includes(query.value.trim().toLowerCase()),
    ) || [],
);
const visible = computed(() =>
  filtered.value.slice((page.value - 1) * 12, page.value * 12),
);
watch([tab, query], () => (page.value = 1));
async function load() {
  busy.value = true;
  error.value = "";
  try {
    data.value = await api<Report>("report", "agent");
    page.value = 1;
  } catch (e) {
    data.value = undefined;
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}
async function exit() {
  try {
    await api("logout", "agent");
    location.replace("#/agent/login");
    location.reload();
  } catch (e) {
    error.value = (e as Error).message;
  }
}
async function copy(link: boolean) {
  if (!data.value) return;
  const code = data.value.agent.code;
  try {
    await navigator.clipboard.writeText(
      link ? location.href.split("#")[0] + "#/register?invite=" + code : code,
    );
    error.value = link ? "已复制注册链接" : "已复制邀请码";
  } catch {
    error.value = "请手动复制邀请码";
  }
}
function details(login: string) {
  query.value = login;
  tab.value = "分成明细";
}
onMounted(load);
</script>
<template>
  <main class="portal">
    <header>
      <div>
        <img
          src="/game-icon.png?v=lotto7"
          width="32"
          height="32"
          alt=""
        /><strong>{{ store.branding.name }}　代理中心</strong
        ><span>{{ data?.agent.login }}</span
        ><button @click="exit"><LogOut :size="16" />退出</button>
      </div>
    </header>
    <article>
      <div class="bar">
        <h1>收入概览</h1>
        <button @click="load" :disabled="busy">
          <RefreshCw :size="15" />刷新
        </button>
      </div>
      <p role="status" v-if="error">{{ error }}</p>
      <template v-if="data && totals">
        <section class="invite">
          <span
            >我的邀请码　<b>{{ data.agent.code }}</b></span
          ><button @click="copy(false)"><Copy :size="15" />复制</button
          ><button @click="copy(true)">复制注册链接</button
          ><span>当前分成 {{ money(data.agent.rate) }}%</span>
        </section>
        <div class="metrics">
          <section>
            <Users />绑定会员<strong>{{ data.users.length }}</strong>
          </section>
          <section>
            <ReceiptText />累计已结消费<strong>{{
              money(totals.spent)
            }}</strong>
          </section>
          <section><Wallet />累计分成<strong>—</strong></section>
        </div>
        <section>
          <div class="bar">
            <nav>
              <button
                v-for="name in ['我的会员', '分成明细']"
                :key="name"
                :class="{ active: tab === name }"
                @click="
                  tab = name;
                  query = '';
                "
              >
                {{ name }}
              </button>
            </nav>
            <label
              ><Search :size="16" /><input
                v-model="query"
                aria-label="搜索会员账号"
                placeholder="搜索会员账号"
            /></label>
          </div>
          <div class="scroll">
            <table>
              <thead>
                <tr>
                  <th>会员账号</th>
                  <template v-if="tab === '我的会员'"
                    ><th>绑定日期</th>
                    <th>已结笔数</th></template
                  ><template v-else
                    ><th>结算时间（北京）</th>
                    <th>订单号</th>
                    <th>彩种 / 期号</th>
                    <th>结算比例</th></template
                  >
                  <th>已结消费</th>
                  <th>分成</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="r in visible" :key="'id' in r ? r.id : r.login">
                  <template v-if="'count' in r"
                    ><td>
                      <button @click="details(r.login)">{{ r.login }}</button>
                    </td>
                    <td>{{ r.joined }}</td>
                    <td>{{ r.count }}</td></template
                  >
                  <template v-else
                    ><td>{{ r.login }}</td>
                    <td>{{ r.time }}</td>
                    <td>{{ r.id }}</td>
                    <td>{{ r.game }} / {{ r.period }}</td>
                    <td>{{ money(r.rate) }}%</td></template
                  >
                  <td>{{ money(r.spent) }}</td>
                  <td>{{ r.income == null ? "—" : money(r.income) }}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p v-if="!filtered.length">暂无匹配记录</p>
          <footer>
            <button :disabled="page <= 1" @click="page--">上一页</button
            >{{ page }} / {{ Math.max(1, Math.ceil(filtered.length / 12))
            }}<button :disabled="page * 12 >= filtered.length" @click="page++">
              下一页
            </button>
          </footer>
        </section>
      </template>
    </article>
  </main>
</template>
<style scoped>
.portal {
  min-height: 100dvh;
  background: #f1f5fa;
  color: #18354a;
  font:
    15px/1.6 Arial,
    "PingFang SC",
    sans-serif;
}
.portal header {
  background: #04272f;
  color: white;
}
.portal header div,
.portal article {
  max-width: 1100px;
  margin: auto;
  padding: 18px;
}
.portal header div,
.portal button,
.invite,
.bar,
.portal label,
.portal nav,
.portal footer {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}
.portal header strong {
  margin-right: auto;
  font-size: 18px;
}
.portal h1 {
  font-size: 22px;
  margin: 4px 0;
}
.portal section {
  background: white;
  border: 1px solid #dce6ee;
  border-radius: 12px;
  padding: 20px;
  min-width: 0;
}
.portal section button,
.portal article button {
  color: #2269a8;
  padding: 6px;
}
.portal button:hover {
  text-decoration: underline;
}
.invite b {
  letter-spacing: 2px;
}
.invite span:last-child {
  margin-left: auto;
}
.metrics {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 16px;
  margin: 16px 0;
}
.metrics svg {
  color: #2787b6;
  vertical-align: middle;
  margin-right: 10px;
}
.metrics strong {
  display: block;
  font-size: 26px;
  margin-top: 8px;
  overflow-wrap: anywhere;
}
.metrics section:last-child {
  background: #07353c;
  color: white;
}
.metrics section:last-child svg {
  color: #ffbb48;
}
.bar {
  justify-content: space-between;
  margin-bottom: 15px;
}
.portal nav button {
  font-size: 16px;
  color: #708392;
}
.portal nav button.active {
  border-bottom: 3px solid #ff9c20;
  color: #113044;
  font-weight: bold;
}
.portal input {
  border: 0;
  padding: 6px;
  width: 145px;
}
.portal label {
  flex-direction: row;
  margin: 0;
  border: 1px solid #d8e5ee;
  border-radius: 6px;
  padding: 3px 10px;
}
.scroll {
  overflow: auto;
}
.portal table {
  width: 100%;
  white-space: nowrap;
  border-collapse: collapse;
}
.portal td,
.portal th {
  border: 0;
  border-bottom: 1px solid #eef2f7;
  padding: 12px;
  text-align: left;
}
.portal th {
  background: #f5f8fd;
}
.portal footer {
  justify-content: flex-end;
  margin-top: 12px;
}
.portal p {
  color: #60748b;
  font-size: 14px;
}
@media (max-width: 650px) {
  .metrics {
    grid-template-columns: 1fr;
    gap: 8px;
  }
  .portal section {
    padding: 12px;
  }
  .metrics strong {
    float: right;
    font-size: 17px;
    margin: 0;
  }
  .invite span:last-child {
    margin-left: 0;
  }
  .portal article {
    padding: 12px;
  }
}
</style>
