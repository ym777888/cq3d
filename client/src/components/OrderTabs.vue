<script setup lang="ts">
/** 在当前导航范围内切换未结和今日已结。 */
import { useRoute, useRouter } from "vue-router";
const route = useRoute(),
  router = useRouter();
</script>
<template>
  <nav class="mb-personal-tabs" aria-label="投注记录">
    <button
      v-for="item in [
        { path: '/orders', name: '未结明细' },
        { path: '/settled', name: '今日已结' },
      ]"
      :key="item.path"
      :class="{ active: route.path === item.path }"
      @click="
        router.push({
          path: item.path,
          query: { layout: 'mobile', from: route.query.from },
        })
      "
    >
      {{ item.name }}
    </button>
  </nav>
</template>
