<script setup lang="ts">
/** 共享 6 列 8 行贴图。裁去分隔线，网格和圆形头像使用相同的定位。 */
defineProps<{ index: number; square?: boolean }>();
</script>
<template>
  <span class="avatar-sprite" :class="{ square }" aria-hidden="true"
    ><i
      :style="{
        backgroundPosition:
          (index % 6) * 20 + '% ' + (Math.floor(index / 6) * 100) / 7 + '%',
      }"
  /></span>
</template>
<style scoped>
.avatar-sprite {
  display: inline-block;
  flex: none;
  vertical-align: middle;
  overflow: hidden;
  width: var(--avatar-size, 40px);
  aspect-ratio: 1;
  border-radius: 50%;
  background: #eff2f8;
}
.square {
  width: 100%;
  border-radius: 0;
}
i {
  display: block;
  width: 100%;
  height: 100%;
  background: url("../assets/avatars.webp") no-repeat;
  background-size: 600% 800%;
  transform: scale(1.025);
}
</style>
