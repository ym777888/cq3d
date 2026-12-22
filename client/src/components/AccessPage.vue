<script setup lang="ts">
/** 会员注册、会员登录与独立代理入口。切换路由销毁旧表单，邀请码仅在注册提交一次。 */
import { ref, computed, onMounted, onUnmounted } from "vue";
import { useRoute, useRouter } from "vue-router";
import {
  UserRound,
  LockKeyhole,
  ShieldCheck,
  Ticket,
  Eye,
  EyeOff,
  ChevronRight,
} from "lucide-vue-next";
import { store } from "../store";
import { api, platformSession, syncMember } from "../session";
const route = useRoute(),
  router = useRouter();
const agent = route.path === "/agent/login",
  recover = route.path === "/recover",
  recovery = ref(""),
  register = route.path === "/register";
const role = agent ? "agent" : "member";
const login = ref(""),
  password = ref(""),
  confirm = ref(""),
  code = ref(""),
  invite = ref(String(route.query.invite || "")),
  visible = ref(false);
const challenge = ref({ id: "", image: "" }),
  error = ref(""),
  busy = ref(false),
  loading = ref(false);
const label = computed(() =>
  recover
    ? "重置密码"
    : agent
      ? "登录代理"
      : register
        ? "注册会员"
        : "登录会员",
);
/** 每次认证尝试消耗当前验证码。 */
async function refresh() {
  if (loading.value) return;
  loading.value = true;
  code.value = "";
  try {
    challenge.value = await api("captcha", role);
  } catch {
    error.value = "验证码加载失败，请点击重试";
  } finally {
    loading.value = false;
  }
}
// 路由首次加载时已查询会话。网络恢复或后台改名后只更新名称，保留已填写的表单。
let refreshing = false;
let titleTimer: ReturnType<typeof setInterval>;
async function refreshTitle() {
  if (refreshing || document.hidden) return;
  refreshing = true;
  try {
    await platformSession(role);
  } catch {
    // 暂时沿用上次成功读取的名称。
  } finally {
    refreshing = false;
  }
}
onMounted(() => {
  void refresh();
  window.addEventListener("online", refreshTitle);
  document.addEventListener("visibilitychange", refreshTitle);
  titleTimer = setInterval(refreshTitle, 30000);
});
onUnmounted(() => {
  clearInterval(titleTimer);
  window.removeEventListener("online", refreshTitle);
  document.removeEventListener("visibilitychange", refreshTitle);
});
/** 完成角色认证后仅为会员加载会员快照。 */
async function submit() {
  if (busy.value || loading.value) return;
  if ((register || recover) && password.value !== confirm.value) {
    error.value = "两次输入的密码不一致";
    return;
  }
  // 完整校验粘贴或链接带入的内容，避免截断长码后误绑其他代理。
  if (register && invite.value && !/^[1-9][0-9]{5}$/.test(invite.value)) {
    error.value = "请输入六位数字代理邀请码，首位不能为 0";
    return;
  }
  busy.value = true;
  error.value = "";
  try {
    await api(recover ? "recover" : register ? "register" : "login", role, {
      code: recover ? recovery.value : undefined,
      login: login.value.trim(),
      password: password.value,
      challenge: challenge.value.id,
      captcha: code.value,
      invite: invite.value,
    });
    if (recover) {
      location.replace("#/login?changed=1");
      location.reload();
      return;
    }
    if (!agent) await syncMember();
    await router.replace(agent ? "/agent" : "/");
  } catch (e) {
    error.value = (e as Error).message;
    await refresh();
  } finally {
    busy.value = false;
  }
}
</script>
<template>
  <main class="access">
    <section class="gate">
      <div class="mark">
        <img src="/game-icon.png?v=lotto7" width="64" height="64" alt="" />
        <strong v-if="store.branding.name">{{ store.branding.name }}</strong>
      </div>
      <nav aria-label="选择登录身份">
        <router-link
          :to="register ? route.fullPath : '/login'"
          :class="{ selected: !agent }"
          >{{
            recover ? "找回密码" : register ? "会员注册" : "会员登录"
          }}</router-link
        ><router-link to="/agent/login" :class="{ selected: agent }"
          >代理登录</router-link
        >
      </nav>
      <form @submit.prevent="submit">
        <p v-if="route.query.changed === '1'" role="status">
          密码已更新，请重新登录
        </p>
        <label
          ><UserRound /><input
            v-model="login"
            aria-label="账号"
            autocomplete="username"
            required
            maxlength="32"
            :placeholder="
              register
                ? '设置账号（4–32 位）'
                : agent
                  ? '输入您的代理账号'
                  : '输入您的账号'
            "
        /></label>
        <label
          ><LockKeyhole /><input
            v-model="password"
            aria-label="密码"
            :autocomplete="
              register || recover ? 'new-password' : 'current-password'
            "
            required
            :type="visible ? 'text' : 'password'"
            maxlength="128"
            :placeholder="
              register || recover ? '设置密码（至少 8 位）' : '输入您的密码'
            " /><button
            type="button"
            class="reveal"
            :aria-label="visible ? '隐藏密码' : '显示密码'"
            @click="visible = !visible"
          >
            <EyeOff v-if="visible" /><Eye v-else /></button
        ></label>
        <template v-if="recover">
          <label
            ><Ticket /><input
              type="password"
              v-model.trim="recovery"
              maxlength="64"
              required
              autocomplete="off"
              aria-label="一次性恢复码"
              placeholder="输入预先保存的恢复码"
          /></label>
          <small
            >仅适用于已保存有效恢复码的账号。重置后所有设备和只读接口将退出。</small
          >
        </template>
        <template v-if="register || recover"
          ><label
            ><ShieldCheck /><input
              v-model="confirm"
              type="password"
              aria-label="确认密码"
              required
              placeholder="再次输入密码"
              autocomplete="new-password"
          /></label>
          <label v-if="register"
            ><Ticket /><input
              v-model.trim="invite"
              inputmode="numeric"
              placeholder="6 位代理邀请码（选填）"
              aria-label="代理邀请码"
          /></label>
          <small v-if="register"
            >每位会员仅可绑定一名代理，注册后不可更换。</small
          ></template
        >
        <label
          ><ShieldCheck /><input
            required
            v-model="code"
            aria-label="验证码"
            maxlength="4"
            inputmode="numeric"
            autocomplete="off"
            placeholder="验证码"
          /><button
            type="button"
            class="verify"
            aria-label="刷新验证码"
            @click="refresh"
          >
            <img
              v-if="challenge.image"
              :src="challenge.image"
              alt="点击换一张"
            /><span v-else>{{ loading ? "加载中" : "点击重试" }}</span>
          </button></label
        >
        <div role="alert" v-if="error">{{ error }}</div>
        <button class="enter" :disabled="busy || loading">
          {{ busy ? "请稍候…" : label }}
        </button>
        <div class="links">
          <router-link
            class="sub"
            :to="register || agent || recover ? '/login' : '/register'"
            >{{
              register || recover
                ? "已有账号，返回登录"
                : agent
                  ? "返回会员登录"
                  : "注册会员"
            }}<ChevronRight :size="17"
          /></router-link>
          <router-link
            v-if="!register && !agent && !recover"
            to="/recover"
            class="sub"
            >忘记密码</router-link
          >
        </div>
      </form>
    </section>
  </main>
</template>
<style scoped>
.access {
  --accent: #b7190a;
  --red: linear-gradient(100deg, #bc1908, #920f03);
  min-height: 100dvh;
  display: grid;
  place-items: center;
  padding: 32px 16px;
  background: #f5f5f7;
  color: #333;
}
.gate {
  width: min(100%, 440px);
  min-width: 0;
  border-radius: 18px;
  overflow: hidden;
  background: white;
  box-shadow: 0 10px 40px #41150a12;
}
.mark {
  position: relative;
  isolation: isolate;
  overflow: hidden;
  background: var(--red);
  color: white;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 14px;
  padding: 38px 22px;
}
.mark::before,
.mark::after {
  content: "";
  position: absolute;
  z-index: -1;
  width: 300px;
  height: 300px;
  border-radius: 50%;
  border: 1px solid #ffffff26;
  box-shadow:
    0 0 0 22px #fff1,
    0 0 0 46px #ffffff08;
}
.mark::before {
  left: -190px;
  bottom: 35%;
}
.mark::after {
  right: -175px;
  top: 45%;
}
.mark img {
  flex: none;
  filter: drop-shadow(0 4px 6px #53070040);
}
.mark strong {
  font-size: clamp(23px, 7vw, 30px);
  letter-spacing: 1px;
  overflow-wrap: anywhere;
}
.gate nav {
  display: flex;
  border-bottom: 1px solid #eee;
}
.gate a {
  color: inherit;
  text-decoration: none;
}
.gate nav a {
  position: relative;
  flex: 1;
  text-align: center;
  color: #777;
  font-size: 17px;
  padding: 19px 0 17px;
}
.gate nav .selected {
  color: var(--accent);
  font-weight: 600;
}
.selected::after {
  content: "";
  position: absolute;
  bottom: -1px;
  left: 50%;
  transform: translateX(-50%);
  width: 64px;
  height: 3px;
  background: var(--accent);
  border-radius: 3px;
}
.gate form {
  display: grid;
  padding: 16px clamp(20px, 6vw, 32px) 22px;
  gap: 6px;
}
.gate label {
  display: flex;
  flex-direction: row;
  align-items: center;
  gap: 12px;
  margin: 0;
  padding: 4px 0;
  min-height: 60px;
  border-bottom: 1px solid #e9e9e9;
  color: var(--accent);
}
.gate label:focus-within {
  border-color: var(--accent);
}
.gate input {
  flex: 1;
  width: 0;
  border: 0;
  outline: none;
  font-size: 16px;
  padding: 8px 0;
  color: #333;
}
.gate input:-webkit-autofill {
  -webkit-text-fill-color: #333;
  box-shadow: inset 0 0 0 60px white;
}
.gate input::placeholder {
  color: #999;
}
.gate svg {
  flex: none;
}
.gate label svg {
  width: 21px;
  height: 21px;
  stroke-width: 1.7;
}
.reveal {
  color: #888;
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  margin-right: -10px;
}
.verify {
  border-radius: 5px;
  overflow: hidden;
  background: #f6f6f6;
  padding: 0;
  width: min(38%, 108px);
  height: 44px;
}
.verify img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
}
.enter {
  color: white;
  background: var(--red);
  font-size: 17px;
  font-weight: 600;
  letter-spacing: 1px;
  border-radius: 26px;
  height: 49px;
  margin-top: 20px;
}
.enter:enabled:hover {
  filter: brightness(1.08);
}
.enter:enabled:active {
  filter: brightness(0.93);
}
.links {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-top: 6px;
}
.gate .sub {
  display: inline-flex;
  align-items: center;
  min-height: 42px;
  color: var(--accent);
}
.gate .sub:only-child {
  margin: auto;
}
.gate .sub + .sub {
  color: #777;
}
.gate small {
  color: #777;
  font-size: 13px;
  line-height: 1.6;
}
.gate [role="alert"],
.gate [role="status"] {
  color: var(--accent);
  margin: 8px 0 0;
}
@media (max-width: 500px) {
  .access {
    padding: 0;
    align-items: start;
    background: white;
  }
  .gate {
    width: 100%;
    border-radius: 0;
    box-shadow: none;
  }
  .mark {
    padding: calc(6dvh + env(safe-area-inset-top)) 20px 6dvh;
  }
  .gate form {
    padding-bottom: max(18px, env(safe-area-inset-bottom));
  }
}
@media (max-height: 740px) {
  .mark {
    padding: calc(20px + env(safe-area-inset-top)) 18px 20px;
  }
  .mark img {
    width: 50px;
    height: 50px;
  }
  .gate form {
    padding-top: 8px;
    gap: 3px;
  }
  .gate label {
    min-height: 52px;
  }
  .enter {
    margin-top: 14px;
  }
}
</style>
