<script setup lang="ts">
/** 会员中心复用当前会话、头像和余额。充提记录按类型进入会员自己的申请列表。 */
import type { Component } from "vue";
import { useRouter } from "vue-router";
import {
  ChevronRight,
  ClipboardList,
  Book,
  Clipboard,
  ContactRound,
  LockKeyhole,
  Headset,
  ReceiptText,
  LogOut,
  RotateCw,
} from "lucide-vue-next";
import AvatarSprite from "./AvatarSprite.vue";
import { avatar } from "../session";
import { store } from "../store";

defineProps<{
  account: string;
  menu: ReadonlyArray<{
    name: string;
    path: string;
    icon: Component;
    color: string;
  }>;
}>();
const emit = defineEmits<{
  refresh: [];
  navigate: [path: string];
  logout: [];
}>();
const router = useRouter();
const records = [
  { name: "投注记录", icon: ClipboardList, path: "/orders" },
  { name: "历史报表", icon: Book, path: "/PersonalReport" },
  { name: "充值记录", icon: Clipboard, path: "/mobile/deposit" },
  { name: "提现记录", icon: Clipboard, path: "/mobile/withdraw" },
];
const actions = [
  { name: "基本资料", icon: ContactRound, path: "/profile/info" },
  { name: "修改密码", icon: LockKeyhole, path: "/profile/password" },
  { name: "在线客服", icon: Headset, path: "/mobile/service" },
  { name: "交易流水", icon: ReceiptText, path: "/profile/ledger" },
  { name: "退出登录", icon: LogOut, path: "logout" },
];
/** 从个人中心打开子页时保留移动版布局和返回位置。 */
function open(name: string, path: string) {
  if (path === "logout") return emit("logout");
  router.push({
    path,
    query: {
      layout: "mobile",
      from: "/mobile/profile",
      view: name === "充值记录" || name === "提现记录" ? "records" : undefined,
    },
  });
}
</script>
<template>
  <main class="member-center" aria-label="我的">
    <section class="member-card">
      <button
        class="mb-avatar"
        aria-label="设置头像"
        @click="open('设置头像', '/profile/avatar')"
      >
        <AvatarSprite :index="avatar" />
      </button>
      <div class="member-details">
        <button class="account-name" @click="open('基本资料', '/profile/info')">
          {{ account }}
        </button>
        <div class="balance">
          余额：<span>{{ store.balance.toFixed(2) }}</span
          ><button aria-label="刷新余额" @click="emit('refresh')">
            <RotateCw :size="16" :stroke-width="1.5" />
          </button>
        </div>
        <div class="funds">
          <button @click="open('充值', '/mobile/deposit')">充值</button>
          <button @click="open('提现', '/mobile/withdraw')">提现</button>
        </div>
      </div>
    </section>
    <nav class="records" aria-label="记录查询">
      <button
        v-for="item in records"
        :key="item.name"
        @click="open(item.name, item.path)"
      >
        <component :is="item.icon" :stroke-width="1.35" aria-hidden="true">
          <path
            v-if="item.name !== '投注记录'"
            d="M9 9l3 3 3-3m-6 3h6m-6 2.5h6M12 12v5"
          />
          <path v-if="item.name === '提现记录'" d="M16 18h7m-3-3 3 3-3 3" />
        </component>
        {{ item.name }}
      </button>
    </nav>
    <nav class="actions" aria-label="账户功能">
      <button
        v-for="item in actions"
        :key="item.name"
        @click="open(item.name, item.path)"
      >
        <component :is="item.icon" :stroke-width="1.65" aria-hidden="true" />
        {{ item.name }}
      </button>
    </nav>
    <nav class="member-menu" aria-label="更多功能">
      <button
        v-for="item in menu"
        :key="item.path"
        @click="emit('navigate', item.path)"
      >
        <component
          :is="item.icon"
          :color="item.color"
          :size="21"
          :stroke-width="1.8"
          aria-hidden="true"
        />
        {{ item.name }}
        <ChevronRight
          class="menu-arrow"
          :size="18"
          :stroke-width="1.6"
          aria-hidden="true"
        />
      </button>
    </nav>
  </main>
</template>
<style scoped>
.member-center {
  container-type: inline-size;
  color: #333;
  background: white;
}
.member-center button {
  padding: 0;
}
.member-card {
  display: flex;
  gap: 4cqw;
  height: 35cqw;
  padding: 6cqw;
  background: linear-gradient(100deg, #aa2b1a, #86200f);
  color: white;
  font-size: 4.15cqw;
}
.member-card .mb-avatar {
  --avatar-size: 12cqw;
  align-self: flex-start;
  background: white;
}
.member-details {
  min-width: 0;
  flex: 1;
}
.member-details .account-name {
  display: block;
  max-width: 100%;
  font-weight: 600;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  letter-spacing: 0.03em;
  line-height: 1.1;
}
.balance {
  display: flex;
  align-items: center;
  height: 8.6cqw;
}
.balance span {
  margin-left: 2cqw;
}
.balance button {
  display: grid;
  place-items: center;
  width: 8cqw;
  height: 100%;
}
.balance svg {
  width: 4.5cqw;
  height: 4.5cqw;
}
.funds {
  display: flex;
  gap: 4.5cqw;
  margin-top: 2.2cqw;
}
.funds button {
  background: #2bb673;
  border-radius: 1cqw;
  width: 26cqw;
  height: 7cqw;
  font-size: 3.8cqw;
}
.funds button:nth-child(2) {
  background: #eda636;
}
.records,
.actions {
  display: grid;
  font-size: 3.6cqw;
}
.records {
  grid-template-columns: repeat(4, 1fr);
  border-bottom: 12px solid #f5f5f5;
}
.actions {
  grid-template-columns: repeat(3, 1fr);
}
.records button,
.actions button {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
}
.records button {
  gap: 2.3cqw;
  height: 19cqw;
}
.records svg {
  color: #ac2b1b;
  width: 8.3cqw;
  height: 8.3cqw;
}
.actions button {
  gap: 1.5cqw;
  height: 20cqw;
  border-bottom: 1px solid #f5f5f5;
  border-right: 1px solid #f5f5f5;
}
.actions svg {
  color: #60a7d6;
  width: 6.6cqw;
  height: 6.6cqw;
}
.actions button:nth-child(2) svg,
.actions button:last-child svg {
  color: #f27c2b;
}
.member-menu {
  border-top: 12px solid #f5f5f5;
}
.member-menu button {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 3.5cqw;
  padding: 0 4.5cqw;
  min-height: clamp(48px, 13cqw, 60px);
  font-size: clamp(15px, 4cqw, 18px);
}
.member-menu button + button {
  border-top: 1px solid #f0f0f0;
}
.menu-arrow {
  margin-left: auto;
  color: #aaa;
}
.member-menu button:active,
.records button:active,
.actions button:active {
  background: #f8f8f8;
}
.member-card button:active {
  opacity: 0.8;
}
</style>
