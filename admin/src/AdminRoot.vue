<script setup>
/** 管理端唯一入口。服务端确认身份后才加载菜单和业务页面。 */
import { ref, defineAsyncComponent, onMounted, onBeforeUnmount } from "vue";
import { ElMessage } from "element-plus";
import { clearPageKey, operatorApi as api } from "./operator";
const Dashboard = defineAsyncComponent(() => import("./App.vue"));
const platformName = ref("CQ3D");
const operator = ref(""),
  checking = ref(true),
  setup = ref(false),
  busy = ref(false),
  error = ref(""),
  auth = ref({}),
  challenge = ref({});
let generation = 0,
  heartbeat,
  renewing = false;
const channel =
  typeof BroadcastChannel === "undefined"
    ? null
    : new BroadcastChannel("cq3d-admin-session");
/** 只传递状态变化提示，不经标签页消息授予权限或传输令牌。 */
function lock() {
  generation++;
  operator.value = "";
  auth.value = {};
  challenge.value = {};
  setup.value = false;
}
async function refreshCode() {
  const version = generation;
  auth.value.captcha = "";
  try {
    const image = await api("captcha");
    if (version === generation) challenge.value = image;
  } catch {
    if (version === generation)
      error.value = "无法获取验证码，请检查服务端后重试";
  }
}
function expired() {
  clearPageKey();
  if (!operator.value) return;
  lock();
  checking.value = false;
  error.value = "登录已过期，请重新登录";
  refreshCode();
}
/** 刷新时以服务端确认的页面身份恢复后台。 */
async function verify() {
  const version = ++generation;
  try {
    const state = await api("session");
    if (version !== generation) return;
    if (state.platformName) platformName.value = state.platformName;
    if (state.login) {
      operator.value = state.login;
    } else if (operator.value) expired();
    else {
      setup.value = state.setup;
      if (!setup.value) await refreshCode();
    }
  } catch {
    if (version !== generation) return;
    lock();
    error.value = "无法验证登录状态，请检查服务端连接";
  } finally {
    if (version === generation || !operator.value) checking.value = false;
  }
}
/** 页面存在即保活，包含后台标签页。短暂断网不清除登录，401 由统一请求入口处理。 */
async function renew() {
  if (!operator.value || renewing || busy.value) return;
  const version = generation;
  renewing = true;
  try {
    const state = await api("activity");
    if (version === generation && state.login !== operator.value) expired();
  } catch {
    // 网络恢复或下一次心跳时重新验证。
  } finally {
    renewing = false;
  }
}
async function signIn() {
  if (busy.value) return;
  busy.value = true;
  error.value = "";
  try {
    if (setup.value) {
      await api("setup", auth.value);
      auth.value = {};
      setup.value = false;
      ElMessage.success("管理员已创建，请登录");
      await refreshCode();
    } else {
      const state = await api("login", {
        ...auth.value,
        challenge: challenge.value.id,
      });
      lock();
      operator.value = state.login;
    }
  } catch (e) {
    error.value = e.message;
    if (!setup.value) await refreshCode();
  } finally {
    busy.value = false;
  }
}
async function logout() {
  if (busy.value) return;
  busy.value = true;
  try {
    await api("logout");
    lock();
    error.value = "";
    channel?.postMessage("logout");
    await refreshCode();
  } catch {
    ElMessage.error("退出失败，请检查网络后重试");
  } finally {
    busy.value = false;
  }
}
function onVisible() {
  if (!document.hidden) void renew();
}
onMounted(() => {
  void verify();
  heartbeat = setInterval(renew, 5 * 60 * 1000);
  window.addEventListener("admin-expired", expired);
  window.addEventListener("online", renew);
  window.addEventListener("pageshow", renew);
  document.addEventListener("visibilitychange", onVisible);
  if (channel)
    channel.onmessage = ({ data }) => {
      if (data === "logout" && operator.value) expired();
    };
});
onBeforeUnmount(() => {
  lock();
  clearInterval(heartbeat);
  channel?.close();
  window.removeEventListener("admin-expired", expired);
  window.removeEventListener("online", renew);
  window.removeEventListener("pageshow", renew);
  document.removeEventListener("visibilitychange", onVisible);
});
</script>
<template>
  <Dashboard
    v-if="operator"
    :key="operator"
    :operator="operator"
    :platform-name="platformName"
    @rename="platformName = $event"
    @logout="logout"
  />
  <div v-else class="signin">
    <section>
      <div class="identity">
        <img src="/game-icon.png?v=lotto7" width="40" height="40" alt="" />
        {{ platformName }}
        <span>运营管理</span>
      </div>
      <p v-if="checking">正在验证登录状态…</p>
      <el-form v-else label-position="top" @submit.prevent="signIn">
        <h2>{{ setup ? "初始化管理员" : "管理员登录" }}</h2>
        <p v-if="setup">首次使用，请在本机创建管理员账号。</p>
        <el-form-item label="管理员账号"
          ><el-input
            v-model.trim="auth.login"
            size="large"
            placeholder="请输入管理员账号"
            autocomplete="username"
            required
        /></el-form-item>
        <el-form-item label="密码"
          ><el-input
            v-model="auth.password"
            type="password"
            placeholder="请输入密码"
            size="large"
            :autocomplete="setup ? 'new-password' : 'current-password'"
            show-password
            required
        /></el-form-item>
        <el-form-item v-if="!setup" label="验证码"
          ><div class="code">
            <el-input
              v-model="auth.captcha"
              size="large"
              maxlength="4"
              inputmode="numeric"
              placeholder="输入验证码"
              required
            />
            <button type="button" aria-label="刷新验证码" @click="refreshCode">
              <img
                v-if="challenge.image"
                :src="challenge.image"
                alt="换一张"
              /><span v-else>重新获取</span>
            </button>
          </div></el-form-item
        >
        <p v-if="error" role="alert">{{ error }}</p>
        <el-button
          type="primary"
          size="large"
          native-type="submit"
          :loading="busy"
          >{{ setup ? "创建管理员" : "登录" }}</el-button
        >
      </el-form>
    </section>
  </div>
</template>
<style scoped>
.signin {
  min-height: 100dvh;
  display: grid;
  place-items: center;
  padding: 20px;
  background: radial-gradient(ellipse at 50% 0, #233f70, #12213e 75%);
}
.signin section {
  width: min(400px, 100%);
  padding: clamp(20px, 5vw, 36px);
  box-shadow: 0 20px 60px #040c2140;
}
.identity {
  display: flex;
  align-items: center;
  gap: 10px;
  font: bold 23px Arial;
  color: #12213e;
}
.identity span {
  font: 15px sans-serif;
  color: #617389;
  border-left: 1px solid #d5ddeb;
  padding-left: 12px;
}
h2 {
  margin: 28px 0 20px;
}
.code {
  display: flex;
  gap: 12px;
  width: 100%;
}
.code button {
  height: 40px;
  background: #edf4ff;
  border-radius: 7px;
  border: 0;
  cursor: pointer;
  min-width: 104px;
  color: #3067ed;
}
.code img {
  height: 100%;
}
.el-button {
  width: 100%;
  margin-top: 6px;
}
p[role="alert"] {
  color: var(--el-color-danger);
}
</style>
