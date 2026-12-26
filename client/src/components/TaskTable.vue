<script setup lang="ts">
/** 快译记录和聊天停押列表共用同一组追单字段。 */
import type { Task } from "../store";
defineProps<{ tasks: Task[]; emptyText?: string }>();
</script>
<template>
  <div class="table-scroll">
    <table>
      <thead>
        <tr>
          <th>任务号</th>
          <th>游戏</th>
          <th>剩余期数</th>
          <th>倍数</th>
          <th>标签</th>
          <th>状态</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="t in tasks" :key="t.id">
          <td>{{ t.id }}</td>
          <td>{{ t.game }}</td>
          <td>{{ t.periods }}</td>
          <td>{{ t.multiple }}</td>
          <td>{{ t.tag }}</td>
          <td>{{ t.status }}</td>
        </tr>
      </tbody>
    </table>
    <div v-if="!tasks.length" class="empty">
      {{ emptyText || "没有追单任务" }}
    </div>
  </div>
</template>
