<script setup>
/** 房间测试由服务端维持。列表轮询仅用于显示其他管理员的变更和当前测试期次。 */
import { onMounted, onUnmounted, ref } from "vue";
import { ElMessage } from "element-plus";
import { operatorApi } from "./operator";
const rooms = ref([]),
  busy = ref(""),
  error = ref("");
let timer,
  seq = 0;
/** 每次设置明确的目标状态，较早的轮询响应不可覆盖新的操作结果。 */
async function refresh(row) {
  if (busy.value) return;
  const request = ++seq;
  if (row) busy.value = row.game;
  try {
    const data = row
      ? await operatorApi("roomTest", { game: row.game, enabled: !row.enabled })
      : await operatorApi("rooms");
    if (request !== seq) return;
    rooms.value = data.rooms;
    error.value = "";
    if (row)
      ElMessage.success(
        row.title + (row.enabled ? "已关闭测试" : "已开启测试"),
      );
  } catch (e) {
    if (request === seq) error.value = e.message;
  } finally {
    if (request === seq) busy.value = "";
  }
}
onMounted(() => {
  void refresh();
  timer = setInterval(() => {
    if (!document.hidden) void refresh();
  }, 5000);
});
onUnmounted(() => {
  seq++;
  clearInterval(timer);
});
</script>
<template>
  <section>
    <div class="row">
      <h2>房间管理</h2>
      <el-button :disabled="!!busy" @click="refresh()">刷新</el-button>
    </div>
    <el-alert
      title="测试成员头像右下角有烧瓶图标。测试动态不产生注单，不参与结算。"
      type="info"
      :closable="false"
      show-icon
    />
    <p v-if="error" role="alert">{{ error }}</p>
    <el-table :data="rooms" empty-text="暂无房间">
      <el-table-column label="彩种房间" prop="title" min-width="160" />
      <el-table-column label="测试状态" min-width="115"
        ><template #default="{ row }">
          <el-tag :type="row.enabled ? 'success' : 'info'">{{
            row.enabled ? "已开启" : "已关闭"
          }}</el-tag>
        </template></el-table-column
      >
      <el-table-column label="游戏期次" min-width="200"
        ><template #default="{ row }">{{
          row.period ? "第" + row.period + "期" : "—"
        }}</template></el-table-column
      >
      <el-table-column label="本期状态" min-width="110"
        ><template #default="{ row }">{{
          row.phase || "—"
        }}</template></el-table-column
      >
      <el-table-column label="测试人数" min-width="100"
        ><template #default="{ row }">{{
          row.players ?? "—"
        }}</template></el-table-column
      >
      <el-table-column label="操作" fixed="right" width="135" align="center"
        ><template #default="{ row }">
          <el-button
            :type="row.enabled ? 'danger' : 'primary'"
            :plain="row.enabled"
            :disabled="!!busy"
            :loading="busy === row.game"
            @click="refresh(row)"
            >{{ row.enabled ? "关闭测试" : "开启测试" }}</el-button
          >
        </template></el-table-column
      >
    </el-table>
  </section>
</template>
