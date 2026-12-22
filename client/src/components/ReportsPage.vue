<script setup lang="ts">
/** 参考站两周日报表与日期、彩种下钻，所有汇总来自同一 会员已结明细。 */
import { computed, ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import { store, clock, creditedRebate } from "../store";
const route = useRoute(),
  router = useRouter(),
  offset = ref(0);
const done = computed(() =>
  store.orders.filter((o) => ["已中奖", "未中奖"].includes(o.status)),
);
const days = computed(() =>
  Array.from({ length: 14 }, (_, i) => {
    const d = new Date(clock.day + "T00:00:00Z");
    d.setUTCDate(d.getUTCDate() - i - offset.value * 14);
    return {
      date: d.toISOString().slice(0, 10),
      week: [
        "星期日",
        "星期一",
        "星期二",
        "星期三",
        "星期四",
        "星期五",
        "星期六",
      ][d.getUTCDay()],
    };
  }),
);
/** 日期与彩种条件应用于同一集合，避免报表数值与订单明细不一致。 */
function summary(date: string, game?: string) {
  const items = done.value.filter(
    (o) =>
      (o.finished || o.time).startsWith(date.replaceAll("-", "/")) &&
      (!game || o.game === game),
  );
  return {
    estimate: items.reduce((a, o) => a + creditedRebate(o), 0),
    count: items.length,
    amount: items.reduce((s, o) => s + o.amount, 0),
    prize: items.reduce((s, o) => s + o.prize, 0),
  };
}
const detailDate = computed(() => String(route.params.date || ""));
const weeks = computed(() => [days.value.slice(0, 7), days.value.slice(7)]);
/** 累加当前周的日报表，使总计与各日期明细一致。 */
function total(list: { date: string }[]) {
  return list.reduce(
    (a, d) => {
      const s = summary(d.date);
      return {
        estimate: a.estimate + s.estimate,
        count: a.count + s.count,
        amount: a.amount + s.amount,
        prize: a.prize + s.prize,
      };
    },
    { count: 0, amount: 0, prize: 0, estimate: 0 },
  );
}
</script>
<template>
  <section class="panel">
    <div class="reference-page-title">
      报表查询
      <button @click="router.push('/PersonalReport')">个人报表</button>
      <span v-if="detailDate"> / {{ detailDate }}</span>
    </div>
    <template v-if="detailDate"
      ><div class="reference-filter">
        <button class="secondary" @click="router.push('/reports')">
          返回日报表</button
        ><span>{{ detailDate }} 按游戏汇总</span>
      </div>
      <div class="table-scroll">
        <table>
          <thead>
            <tr>
              <th>游戏</th>
              <th>笔数</th>
              <th>下注金额</th>
              <th>有效金额</th>
              <th>退水</th>
              <th>结果</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="g in store.gameOrder">
              <td>{{ g }}</td>
              <td>{{ summary(detailDate, g).count }}</td>
              <td>{{ summary(detailDate, g).amount.toFixed(2) }}</td>
              <td>{{ summary(detailDate, g).amount.toFixed(2) }}</td>
              <td>
                {{ summary(detailDate, g).estimate.toFixed(2) }}
              </td>
              <td>
                {{
                  (
                    summary(detailDate, g).prize - summary(detailDate, g).amount
                  ).toFixed(2)
                }}
              </td>
              <td>
                <button
                  class="text-button"
                  @click="
                    router.push({
                      path: '/settled',
                      query: {
                        date: detailDate,
                        game: g,
                        view: 'detail',
                        effective: '1',
                      },
                    })
                  "
                >
                  查看详单
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div></template
    ><template v-else
      ><div class="reference-filter">
        <button class="secondary" @click="offset++">前两周</button
        ><strong>{{ days[13].date }} 至 {{ days[0].date }}</strong
        ><button class="secondary" :disabled="offset === 0" @click="offset--">
          后两周</button
        ><button class="text-button" @click="offset = 0">本期</button>
      </div>
      <div class="weekly-reports">
        <div class="table-scroll" v-for="week in weeks">
          <table>
            <thead>
              <tr>
                <th>日期</th>
                <th>笔数</th>
                <th>下注金额</th>
                <th>有效金额</th>
                <th>退水</th>
                <th>结果</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="d in week">
                <td>{{ d.date }}（{{ d.week }}）</td>
                <td>{{ summary(d.date).count }}</td>
                <td>{{ summary(d.date).amount.toFixed(2) }}</td>
                <td>{{ summary(d.date).amount.toFixed(2) }}</td>
                <td>
                  {{ summary(d.date).estimate.toFixed(2) }}
                </td>
                <td>
                  <button
                    class="table-link"
                    @click="router.push('/reports/' + d.date)"
                  >
                    {{
                      (summary(d.date).prize - summary(d.date).amount).toFixed(
                        2,
                      )
                    }}
                  </button>
                </td>
              </tr>
              <tr class="total-row">
                <td>总计</td>
                <td>{{ total(week).count }}</td>
                <td>{{ total(week).amount.toFixed(2) }}</td>
                <td>{{ total(week).amount.toFixed(2) }}</td>
                <td>
                  {{ total(week).estimate.toFixed(2) }}
                </td>
                <td>
                  {{ (total(week).prize - total(week).amount).toFixed(2) }}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div></template
    >
  </section>
</template>
