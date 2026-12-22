<script setup lang="ts">
/** 快译只生成预览，记录和追单只读。 */
import { ref, computed, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { store, type Order } from "../store";
const props = defineProps<{ game: string }>(),
  emit = defineEmits<{
    notice: [text: string];
    detail: [order: Order];
  }>(),
  route = useRoute(),
  router = useRouter();
const tabs = ["快速录入", "投注记录", "操作说明", "停押注单"],
  tab = computed(() =>
    tabs.includes(String(route.query.tab)) ? String(route.query.tab) : tabs[0],
  ),
  text = ref(""),
  items = ref<{ content: string; amount: number }[]>([]),
  error = ref("");
const tasks = computed(() => store.tasks.filter((t) => t.game === props.game)),
  records = computed(() =>
    store.orders.filter(
      (o) =>
        o.game === props.game &&
        (o.source === "quick" || o.tag.includes("快译")),
    ),
  );
watch(
  () => props.game,
  () => {
    items.value = [];
    text.value = "";
    error.value = "";
  },
);
watch(text, () => {
  items.value = [];
  error.value = "";
});
/** 保留行号反馈，先校验整段文本，再生成可逐项核对的明细。 */
function generate() {
  error.value = "";
  items.value = [];
  const lines = text.value
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  if (!lines.length) return emit("notice", "请输入文本");
  const generated = [];
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(
      /^(直选|组选三|组选六|独胆|双飞|和值|跨度)\s+([\d,， ]+)\s+(\d+(?:\.\d{1,2})?)(?:元)?$/,
    );
    if (!m) {
      error.value = `第${i + 1}行无法识别，请使用“直选 123 20元”格式`;
      return;
    }
    const amount = Number(m[3]);
    if (amount < 1 || amount > 100000) {
      error.value = `第${i + 1}行金额需为1～100000`;
      return;
    }
    const nums = m[2].trim().split(/[,，\s]+/);
    // 先校验整批，保留直选的前导零并阻止无效组选号进入确认。
    if (
      nums.some((n) => {
        if (!/^\d{1,3}$/.test(n)) return true;
        if (m[1] === "和值") return n.length > 2 || Number(n) > 27;
        if (m[1] === "跨度" || m[1] === "独胆") return n.length !== 1;
        if (m[1] === "双飞") return n.length !== 2;
        if (n.length !== 3) return true;
        return (
          (m[1] === "组选三" && new Set(n).size !== 2) ||
          (m[1] === "组选六" && new Set(n).size !== 3)
        );
      })
    ) {
      error.value = `第${i + 1}行号码格式错误`;
      return;
    }
    if (generated.length + nums.length > 1000) {
      error.value = "每批最多 1000 注";
      return;
    }
    generated.push(...nums.map((n) => ({ content: `${m[1]} · ${n}`, amount })));
  }
  items.value = generated;
}
</script>
<template>
  <section class="panel quick-reference">
    <div class="blue-section-title">
      <strong>{{ game }} — 快译</strong>
    </div>
    <div class="subtabs">
      <button
        v-for="t in tabs"
        :class="{ active: tab === t }"
        @click="router.push({ path: route.path, query: { tab: t } })"
      >
        {{ t }}
      </button>
    </div>
    <div v-if="tab === '快速录入'" class="panel-body">
      <div class="quick-entry-layout">
        <div>
          <textarea
            v-model="text"
            rows="12"
            placeholder="输入玩法、号码和金额"
            aria-label="快译文本"
          />
          <p class="error" v-if="error">{{ error }}</p>
          <div class="quick-entry-actions">
            <button class="primary" @click="generate">预览</button
            ><button
              class="secondary"
              @click="
                text = '';
                items = [];
                error = '';
              "
            >
              清空</button
            ><span
              >共 <strong>{{ items.length }}</strong> 注　共 ¥
              <strong>{{
                items.reduce((s, i) => s + i.amount, 0).toFixed(2)
              }}</strong></span
            >
          </div>
        </div>
        <div class="quick-preview">
          <h3>注单明细</h3>
          <table>
            <thead>
              <tr>
                <th>内容</th>
                <th>金额</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(i, index) in items">
                <td>{{ i.content }}</td>
                <td>{{ i.amount.toFixed(2) }}</td>
                <td>
                  <button
                    class="text-button danger"
                    @click="items.splice(index, 1)"
                  >
                    移除
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
          <div v-if="!items.length" class="empty">生成后在此核对注单</div>
        </div>
      </div>
    </div>
    <div v-else-if="tab === '投注记录'" class="panel-body">
      <div class="reference-filter">
        <span>{{ game }} / 快译标签记录</span
        ><button
          class="secondary"
          @click="router.push({ path: '/orders', query: { game } })"
        >
          查看未结明细</button
        ><button
          class="secondary"
          @click="router.push({ path: '/settled', query: { game } })"
        >
          查看已结明细
        </button>
      </div>
      <div class="table-scroll">
        <table>
          <thead>
            <tr>
              <th>详单号</th>
              <th>下注时间</th>
              <th>内容</th>
              <th>金额</th>
              <th>状态</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="o in records">
              <td>{{ o.id }}</td>
              <td>{{ o.time }}</td>
              <td>{{ o.content }}</td>
              <td>{{ o.amount.toFixed(2) }}</td>
              <td>{{ o.status }}</td>
              <td>
                <button class="text-button" @click="emit('detail', o)">
                  详情
                </button>
              </td>
            </tr>
          </tbody>
        </table>
        <div v-if="!records.length" class="empty">暂无当前彩种的快译记录</div>
      </div>
    </div>
    <div v-else-if="tab === '操作说明'" class="panel-body prose">
      <h3>快译使用说明</h3>
      <p>每行依次输入玩法、号码和金额，多个号码用空格或逗号分隔。</p>
    </div>
    <div v-else class="panel-body">
      <div class="table-scroll">
        <table>
          <thead>
            <tr>
              <th>任务号</th>
              <th>游戏</th>
              <th>剩余期数</th>
              <th>倍数</th>
              <th>标签</th>
              <th>状态</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="t in tasks" :key="t.id">
              <td>{{ t.id }}</td>
              <td>{{ t.game }}</td>
              <td>{{ t.periods }}</td>
              <td>{{ t.multiple }}</td>
              <td>{{ t.tag }}</td>
              <td>{{ t.status }}</td>
            </tr>
          </tbody>
        </table>
        <div v-if="!tasks.length" class="empty">没有追单任务</div>
      </div>
    </div>
  </section>
</template>
