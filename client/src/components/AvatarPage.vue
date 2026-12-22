<script setup lang="ts">
/** 点击只改变预览，保存成功后再替换当前会员的头像。 */
import { ref } from "vue";
import { Check } from "lucide-vue-next";
import { api, member, avatar } from "../session";
import AvatarSprite from "./AvatarSprite.vue";
defineProps<{ mobile?: boolean }>();
const emit = defineEmits<{ back: []; notice: [text: string] }>();
const names =
  "鼠 牛 虎 兔 龙 蛇 马 羊 猴 鸡 狗 猪 白羊座 金牛座 双子座 巨蟹座 狮子座 处女座 天秤座 天蝎座 射手座 摩羯座 水瓶座 双鱼座 小熊猫 企鹅 雪鸮 考拉 三花猫 水獭 狐狸 青蛙 熊猫 北极熊 小鸡 浣熊 红发剑士 花仙子 见习法师 紫发忍者 王子 森林精灵 耳机女孩 眼镜少年 花帽女孩 卷发少年 星星发夹女孩 棒球少年".split(
    " ",
  );
const selection = ref(avatar.value),
  busy = ref(false);
/** 服务端校验编号及账号，失败时保留选择供重试。 */
async function save() {
  if (busy.value) return;
  busy.value = true;
  try {
    const result = await api<{ avatar: number }>("avatar", "member", {
      account: member.value,
      avatar: selection.value,
    });
    avatar.value = result.avatar;
    emit("back");
    emit("notice", "头像已保存");
  } catch (e) {
    emit("notice", (e as Error).message);
  } finally {
    busy.value = false;
  }
}
</script>
<template>
  <section class="avatar-page" aria-label="设置头像">
    <header v-if="!mobile" class="reference-page-title">设置头像</header>
    <div class="avatar-wrap">
      <div class="preview">
        <strong>{{ selection === avatar ? "当前头像" : "头像预览" }}</strong
        ><AvatarSprite :index="selection" /><span>{{ names[selection] }}</span>
      </div>
      <div class="choices" role="group" aria-label="选择头像">
        <button
          type="button"
          v-for="(name, i) in names"
          :key="name"
          :aria-label="name"
          :title="name"
          :aria-pressed="selection === i"
          :disabled="busy"
          @click="selection = i"
        >
          <AvatarSprite :index="i" square /><Check
            v-if="selection === i"
            :size="16"
            :stroke-width="3"
          />
        </button>
      </div>
      <button class="save" :disabled="busy" @click="save">
        {{ busy ? "保存中…" : "保存" }}
      </button>
      <button
        v-if="!mobile"
        class="cancel"
        :disabled="busy"
        @click="emit('back')"
      >
        返回会员资料
      </button>
    </div>
  </section>
</template>
<style scoped>
.avatar-page {
  background: #f3f4f8;
  color: #202a38;
}
.avatar-wrap {
  width: 90%;
  max-width: 510px;
  margin: auto;
  padding: 12px 0 max(20px, env(safe-area-inset-bottom));
}
.preview {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 16px;
  --avatar-size: 46px;
  font-size: 14px;
}
.preview > span:last-child {
  font-size: 13px;
  color: #626c7d;
}
.choices {
  display: grid;
  grid-template-columns: repeat(8, minmax(0, 1fr));
  gap: 2px;
}
.choices button {
  position: relative;
  display: flex;
  padding: 0;
  border: none;
  min-width: 0;
  overflow: hidden;
  border-radius: 3px;
}
.choices button[aria-pressed="true"]:after,
.choices button:hover:after {
  content: "";
  position: absolute;
  inset: 0;
  border: 2px solid #196bd3;
  border-radius: inherit;
}
.choices svg {
  position: absolute;
  bottom: 0;
  right: 0;
  color: #fff;
  background: #196bd3;
  border-radius: 6px 0 0 0;
  padding: 1px;
}
.avatar-page .save {
  display: block;
  width: 90%;
  height: 46px;
  border: 0;
  border-radius: 28px;
  color: #fff;
  background: var(--mb-blue, #356da8);
  margin: 20px auto 0;
  font-size: 16px;
}
.save:hover {
  background: #275f9c;
}
.cancel {
  display: block;
  margin: 12px auto 0;
  background: none;
  border: 0;
  color: #356da8;
}
</style>
