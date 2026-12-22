<script setup lang="ts">
/** 只读令牌仅在签发时展示，切换页面即清除。测试调用使用与外部调用相同的入口。 */
import { onMounted, ref, watch } from "vue";
import { api, member } from "../session";
const props = defineProps<{ docs: boolean }>();
const emit = defineEmits<{ notice: [message: string] }>();
interface Access {
  key?: string;
  expires: string;
  calls: { time: string; operation: string }[];
}
const access = ref<Access>({ expires: "", calls: [] }),
  password = ref(""),
  key = ref(""),
  busy = ref(false),
  history = ref(false);
const base =
  typeof location === "undefined"
    ? "/api/readonly"
    : location.origin + "/api/readonly";
watch(
  () => props.docs,
  () => {
    key.value = password.value = "";
    history.value = false;
  },
);
/** 重新生成时撤销旧令牌，服务端不保存可恢复的明文。 */
async function update(action: string) {
  if (busy.value) return;
  busy.value = true;
  try {
    const result = await api<Access>("access", "member", {
      account: member.value,
      action,
      password: action === "issue" ? password.value : undefined,
    });
    access.value = { expires: result.expires, calls: result.calls };
    if (action !== "status") key.value = result.key || "";
    if (action === "revoke") emit("notice", "已关闭只读接口");
  } catch (e) {
    emit("notice", (e as Error).message);
  } finally {
    password.value = "";
    busy.value = false;
  }
}
onMounted(() => {
  if (!props.docs) void update("status");
});
/** 不在日志中输出凭据或返回的会员数据。 */
async function test() {
  try {
    const res = await fetch(base + "/profile", {
      headers: { Authorization: "Bearer " + key.value },
      credentials: "omit",
      redirect: "error",
    });
    if (!res.ok || (await res.json()).login !== member.value) throw Error();
    emit("notice", "只读接口连接成功");
    await update("status");
  } catch {
    emit("notice", "连接失败，请检查令牌有效期");
  }
}
async function copy() {
  try {
    await navigator.clipboard.writeText(key.value);
    emit("notice", "已复制，请妥善保管");
  } catch {
    emit("notice", "请手动复制");
  }
}
</script>
<template>
  <div class="panel-body">
    <div v-if="docs" class="prose">
      <h3>会员只读接口</h3>
      <p>
        仅查询本人资料和订单。通过 HTTPS 请求，在 Authorization 请求头中使用
        Bearer 和空格加令牌。请勿放入网址。
      </p>
      <code>{{ base }}</code>
      <h4>GET /profile</h4>
      <p>返回会员账号 login。</p>
      <h4>GET /orders?page=1&amp;size=20</h4>
      <p>
        每页 1～100 条，按编号倒序。返回 page、size、items。明细含
        id、game、period、content、cents、prize_cents、state、created_at。金额单位为分，时间为
        UTC。状态 pending、settled、cancelled 分别表示未结、已结、已撤销。
      </p>
      <p>
        400 表示参数错误，401 表示令牌无效或过期，429
        表示请求过多。未提供外部下单权限。
      </p>
    </div>
    <template v-else>
      <div class="reference-subtypes">
        <button :class="{ active: !history }" @click="history = false">
          接口设置</button
        ><button
          :class="{ active: history }"
          @click="
            history = true;
            update('status');
          "
        >
          调用记录
        </button>
      </div>
      <template v-if="!history">
        <p>
          只读接口 ·
          {{
            access.expires
              ? "有效至 " + access.expires + "（北京时间）"
              : "未开启"
          }}
        </p>
        <code>{{ base }}</code>
        <p class="hint">
          令牌允许查询本人账号和订单，有效期 30
          天。重新生成后旧令牌立即失效。
        </p>
        <form class="reference-password" @submit.prevent="update('issue')">
          <label
            >当前密码<input
              v-model="password"
              type="password"
              autocomplete="current-password"
              required
              minlength="8"
              maxlength="128"
          /></label>
          <button class="primary" :disabled="busy">
            {{ access.expires ? "重新生成令牌" : "开启只读接口" }}
          </button>
          <button
            type="button"
            v-if="access.expires"
            class="secondary"
            :disabled="busy"
            @click="update('revoke')"
          >
            撤销令牌
          </button>
        </form>
        <div v-if="key">
          <p>令牌仅本次显示，请妥善保存。</p>
          <input readonly :value="key" aria-label="新令牌" /><button
            class="text-button"
            @click="copy"
          >
            复制</button
          ><button class="secondary" @click="test">测试连接</button
          ><button class="text-button" @click="key = ''">隐藏</button>
        </div>
      </template>
      <template v-else
        ><p>最近 50 次成功调用（北京时间）</p>
        <table>
          <thead>
            <tr>
              <th>时间</th>
              <th>接口</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="call in access.calls">
              <td>{{ call.time }}</td>
              <td>GET /{{ call.operation }}</td>
            </tr>
          </tbody>
        </table>
        <p v-if="!access.calls.length" class="empty">暂无调用记录</p></template
      >
    </template>
  </div>
</template>
