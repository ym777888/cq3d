<script setup lang="ts">
import MemberAccess from "./MemberAccess.vue";
import AvatarSprite from "./AvatarSprite.vue";
import { api, member, avatar } from "../session";
/** 个人中心共用资料、账变、接口及密码页，资料只读，头像由独立页面管理。 */
import { computed, ref, watch } from "vue";
import { useRouter } from "vue-router";
import { profilePages, profilePath } from "../catalog";
import { store } from "../store";
const props = defineProps<{ tab: string }>(),
  emit = defineEmits<{ notice: [text: string] }>(),
  router = useRouter();
const page = ref(1),
  size = ref(20),
  transaction = ref("全部"),
  date = ref(""),
  old = ref(""),
  password = ref(""),
  confirm = ref(""),
  busy = ref(false);
const money = (n: number) => n.toFixed(2);
const ledger = computed(() =>
  store.ledger.filter(
    (l) =>
      (transaction.value === "全部" || l.type === transaction.value) &&
      (!date.value || l.time.startsWith(date.value.replaceAll("-", "/"))),
  ),
);
watch(
  () => props.tab,
  () => {
    page.value = 1;
    transaction.value = "全部";
    date.value = "";
    old.value = password.value = confirm.value = "";
  },
);
watch([transaction, date, size], () => (page.value = 1));
/** 服务端更改密码后废止全部会话，重载以释放内存中的账号信息。 */
async function changePassword() {
  if (busy.value) return;
  if (password.value !== confirm.value)
    return emit("notice", "两次新密码不一致");
  busy.value = true;
  try {
    await api("password", "member", {
      account: member.value,
      old: old.value,
      password: password.value,
    });
    location.replace("#/login?changed=1");
    location.reload();
  } catch (e) {
    emit("notice", (e as Error).message);
  } finally {
    old.value = password.value = confirm.value = "";
    busy.value = false;
  }
}
</script>
<template>
  <section class="panel reference-profile">
    <div class="subtabs">
      <button
        v-for="p in profilePages"
        :class="{ active: tab === p.name }"
        @click="router.push(profilePath(p.name))"
      >
        {{ p.name }}
      </button>
    </div>
    <dl v-if="tab === '会员资料'" class="profile-info">
      <div>
        <dt>会员账号</dt>
        <dd>
          <button
            class="profile-avatar"
            aria-label="设置头像"
            @click="router.push('/profile/avatar')"
          >
            <AvatarSprite :index="avatar" /></button
          >{{ member }}
        </dd>
      </div>
      <div>
        <dt>注册日期</dt>
        <dd>{{ store.joined }}</dd>
      </div>
      <div>
        <dt>账户状态</dt>
        <dd class="positive">正常</dd>
      </div>
      <div>
        <dt>账户余额</dt>
        <dd>{{ money(store.balance) }}</dd>
      </div>
    </dl>
    <div v-else-if="tab === '账变明细'" class="panel-body">
      <div class="reference-filter">
        <label
          >交易类型<select v-model="transaction">
            <option>全部</option>
            <option v-for="t in [...new Set(store.ledger.map((l) => l.type))]">
              {{ t }}
            </option>
          </select></label
        ><label>日期<input type="date" v-model="date" /></label
        ><button
          class="secondary"
          @click="
            date = '';
            transaction = '全部';
          "
        >
          重置
        </button>
      </div>
      <div class="table-scroll">
        <table>
          <thead>
            <tr>
              <th>时间</th>
              <th>额度类型</th>
              <th>交易类型</th>
              <th>初始余额</th>
              <th>账变明细</th>
              <th>冻结变动</th>
              <th>可用余额</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="(l, i) in ledger.slice((page - 1) * size, page * size)"
              :key="i"
            >
              <td>{{ l.time }}</td>
              <td>现金额度</td>
              <td>{{ l.type }}</td>
              <td>{{ money(l.balance - l.change) }}</td>
              <td>
                <strong :class="l.change >= 0 ? 'positive' : 'negative'"
                  >{{ l.change > 0 ? "+" : "" }}{{ money(l.change) }}</strong
                ><small>{{ l.fundId ? "申请 #" + l.fundId : l.note }}</small>
              </td>
              <td>{{ l.frozenChange ? money(l.frozenChange) : "—" }}</td>
              <td>{{ money(l.balance) }}</td>
            </tr>
          </tbody>
        </table>
        <div v-if="!ledger.length" class="empty">没有符合条件的账变记录</div>
      </div>
      <div class="pagination">
        <select v-model.number="size">
          <option :value="20">20条/页</option>
          <option :value="50">50条/页</option></select
        ><span>共 {{ ledger.length }} 条</span
        ><button :disabled="page <= 1" @click="page--">上一页</button
        ><b>{{ page }}</b
        ><button :disabled="page * size >= ledger.length" @click="page++">
          下一页
        </button>
      </div>
    </div>
    <MemberAccess
      v-else-if="tab === 'API接口' || tab === '接口文档'"
      :key="tab"
      :docs="tab === '接口文档'"
      @notice="emit('notice', $event)"
    />
    <form v-else class="reference-password" @submit.prevent="changePassword">
      <label>
        旧的密码
        <input
          v-model="old"
          type="password"
          placeholder="旧密码"
          autocomplete="current-password"
          required
        />
      </label>
      <label>
        新的密码
        <input
          v-model="password"
          type="password"
          placeholder="新密码（8～128 位）"
          autocomplete="new-password"
          minlength="8"
          maxlength="128"
          required
        />
      </label>
      <label>
        确认密码
        <input
          v-model="confirm"
          type="password"
          placeholder="确认密码"
          autocomplete="new-password"
          required
        />
      </label>
      <button type="submit" :disabled="busy">
        {{ busy ? "修改中…" : "确认修改" }}
      </button>
    </form>
  </section>
</template>
<style>
.profile-avatar {
  background: none;
  border: none;
  padding: 0;
  margin-right: 12px;
  vertical-align: middle;
  border-radius: 50%;
}
.mb-app .profile-avatar {
  display: none;
}
</style>
