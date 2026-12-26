<script setup lang="ts">
import RuleText from "./RuleText.vue";
/** 公告列表供常规页面和房间弹窗复用。 */
import { store } from "../store";
</script>
<template>
  <section class="panel">
    <div class="reference-page-title">系统公告</div>
    <div class="panel-body">
      <p v-if="!store.notices.length">暂无已发布公告</p>
      <article v-for="a in store.notices" :key="a.id" class="announcement-item">
        <h3>{{ a.title }}</h3>
        <small>{{ a.published }}</small>
        <RuleText :value="a.body" />
      </article>
    </div>
  </section>
</template>
