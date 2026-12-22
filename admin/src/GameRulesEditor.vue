<script setup>
/** 每类说明独立保留选区与撤销历史，关闭弹窗后丢弃草稿。 */
import { computed, ref } from "vue";
import { ElMessage, ElColorPicker } from "element-plus";
import { EditorContent, useEditor } from "@tiptap/vue-3";
import { TextStyle, Color, FontSize } from "@tiptap/extension-text-style";
import StarterKit from "@tiptap/starter-kit";
import { RefreshLeft, RefreshRight } from "@element-plus/icons-vue";
import { operatorApi } from "./operator";

const props = defineProps({ game: { type: Object, required: true } });
const emit = defineEmits(["closed", "saved"]);
const visible = ref(true),
  saving = ref(false),
  active = ref("calculationRules");
const prefix = "<!--cq3d:rich-->";
const labels = { calculationRules: "游戏计算规则", bettingRules: "投注规则" };

/** 旧说明按纯文本导入，保留换行和字面上的 HTML。 */
function createField(key) {
  const raw = props.game[key] || "";
  const content = raw.startsWith(prefix)
    ? raw.slice(prefix.length)
    : {
        type: "doc",
        content: raw.split(/\r?\n/).map((text) => ({
          type: "paragraph",
          content: text ? [{ type: "text", text }] : [],
        })),
      };
  const dirty = ref(false);
  const instance = useEditor({
    content,
    parseOptions: { preserveWhitespace: "full" },
    extensions: [
      TextStyle,
      Color,
      FontSize,
      StarterKit.configure({
        heading: { levels: [3] },
        code: false,
        codeBlock: false,
        blockquote: false,
        link: false,
        horizontalRule: false,
        trailingNode: false,
      }),
    ],
    editorProps: {
      // 粘贴外部文档时忽略不支持的字号和颜色，避免整篇规则无法保存。
      transformPastedHTML(html) {
        const template = document.createElement("template");
        template.innerHTML = html;
        for (const span of template.content.querySelectorAll("span[style]")) {
          const { fontSize, color } = span.style;
          span.removeAttribute("style");
          if (/^(?:1[2-9]|2\d|3[0-6])px$/.test(fontSize))
            span.style.fontSize = fontSize;
          if (/^rgb\(\d{1,3}, ?\d{1,3}, ?\d{1,3}\)$/.test(color))
            span.style.color = color;
        }
        return template.innerHTML;
      },
      attributes: {
        "aria-label": labels[key],
        role: "textbox",
        "aria-multiline": "true",
      },
    },
    onUpdate: () => {
      dirty.value = true;
    },
  });
  return { instance, dirty };
}
const fields = {
  calculationRules: createField("calculationRules"),
  bettingRules: createField("bettingRules"),
};
const editor = computed(() => fields[active.value].instance.value);
const sizes = [12, 14, 15, 16, 18, 20, 22, 24, 26, 28, 30, 32, 36];
const colors = [
  "#192842",
  "#606266",
  "#e53935",
  "#f57c00",
  "#d4a017",
  "#16803c",
  "#00838f",
  "#3067ed",
  "#673ab7",
  "#c2185b",
];

/** 恢复编辑器选区，单独重置字号或颜色时保留其他格式。 */
function applyTextStyle(kind, value) {
  const chain = editor.value.chain().focus();
  if (kind === "size")
    return (value ? chain.setFontSize(value) : chain.unsetFontSize()).run();
  return (value ? chain.setColor(value) : chain.unsetColor()).run();
}

const tools = [
  ["标题", "heading", "toggleHeading", { level: 3 }],
  ["加粗", "bold", "toggleBold"],
  ["斜体", "italic", "toggleItalic"],
  ["下划线", "underline", "toggleUnderline"],
  ["删除线", "strike", "toggleStrike"],
  ["无序列表", "bulletList", "toggleBulletList"],
  ["有序列表", "orderedList", "toggleOrderedList"],
];

/** 仅提交已编辑的说明，空文档清除对应规则。 */
async function save() {
  if (saving.value) return;
  const changes = {};
  for (const [key, field] of Object.entries(fields)) {
    if (!field.dirty.value) continue;
    const doc = field.instance.value;
    if (doc.state.doc.textContent.length > 5000) {
      active.value = key;
      return ElMessage.warning(labels[key] + "不能超过 5000 字");
    }
    changes[key] = doc.state.doc.textContent.trim()
      ? prefix + doc.getHTML()
      : "";
  }
  if (!Object.keys(changes).length) {
    visible.value = false;
    return;
  }
  saving.value = true;
  try {
    await operatorApi("saveGameRules", { game: props.game.id, ...changes });
    emit("saved");
    visible.value = false;
    ElMessage.success("规则已保存");
  } catch (e) {
    ElMessage.error(e.message);
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <el-dialog
    v-model="visible"
    :title="game.game + ' · 编辑规则'"
    class="game-rule-dialog"
    width="80vw"
    align-center
    append-to-body
    :close-on-click-modal="false"
    :show-close="!saving"
    :close-on-press-escape="!saving"
    @closed="emit('closed')"
  >
    <el-radio-group v-model="active" aria-label="规则类型">
      <el-radio-button v-for="(label, key) in labels" :key="key" :value="key">{{
        label
      }}</el-radio-button>
    </el-radio-group>
    <div class="rule-workspace">
      <div
        v-if="editor"
        class="rule-tools"
        role="toolbar"
        aria-label="文本格式"
        @mousedown.prevent
      >
        <el-select
          class="rule-size"
          aria-label="字号"
          placeholder="字号"
          :model-value="editor.getAttributes('textStyle').fontSize || ''"
          @change="applyTextStyle('size', $event)"
          @mousedown.stop
        >
          <el-option label="默认字号" value="" />
          <el-option
            v-for="size in sizes"
            :key="size"
            :label="size + ' px'"
            :value="size + 'px'"
          />
        </el-select>
        <span class="rule-color" @mousedown.stop>
          文字颜色
          <el-color-picker
            aria-label="文字颜色"
            color-format="hex"
            :predefine="colors"
            :model-value="editor.getAttributes('textStyle').color || null"
            @change="applyTextStyle('color', $event)"
          />
        </span>
        <el-button
          v-for="[label, format, command, options] in tools"
          :key="format"
          text
          :aria-pressed="editor.isActive(format)"
          :type="editor.isActive(format) ? 'primary' : 'default'"
          :bg="editor.isActive(format)"
          @click="editor.chain().focus()[command](options).run()"
          >{{ label }}</el-button
        >
        <el-button
          text
          @click="editor.chain().focus().unsetAllMarks().clearNodes().run()"
          >清除格式</el-button
        >
        <el-button
          text
          :icon="RefreshLeft"
          title="撤销"
          aria-label="撤销"
          :disabled="!editor.can().undo()"
          @click="editor.chain().focus().undo().run()"
        />
        <el-button
          text
          :icon="RefreshRight"
          title="重做"
          aria-label="重做"
          :disabled="!editor.can().redo()"
          @click="editor.chain().focus().redo().run()"
        />
      </div>
      <EditorContent
        v-for="(field, key) in fields"
        :key="key"
        v-show="active === key"
        :editor="field.instance.value"
        class="rule-content"
      />
    </div>
    <template #footer>
      <span class="rule-count"
        >{{ editor?.state.doc.textContent.length || 0 }} / 5000</span
      >
      <el-button :disabled="saving" @click="visible = false">取消</el-button>
      <el-button type="primary" :loading="saving" @click="save">保存</el-button>
    </template>
  </el-dialog>
</template>

<style>
.el-dialog.game-rule-dialog {
  height: 80vh;
  height: 80dvh;
  display: flex;
  flex-direction: column;
}
.game-rule-dialog .el-dialog__body,
.game-rule-dialog .rule-workspace {
  display: flex;
  flex-direction: column;
  min-height: 0;
  flex: 1;
}
.game-rule-dialog .rule-workspace {
  margin-top: 14px;
  border: 1px solid var(--el-border-color);
  border-radius: 7px;
  overflow: hidden;
}
.game-rule-dialog .rule-tools {
  display: flex;
  flex-wrap: wrap;
  padding: 5px;
  background: #f5f8fc;
  border-bottom: 1px solid var(--el-border-color-light);
  max-height: 40%;
  overflow: auto;
}
.game-rule-dialog .rule-size {
  width: 104px;
}
.game-rule-dialog .rule-color {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin: 0 10px;
  font-size: 14px;
}
.game-rule-dialog .rule-tools .el-button {
  margin: 0;
  padding: 7px 10px;
}
.game-rule-dialog .rule-content {
  flex: 1;
  overflow: auto;
}
.game-rule-dialog .tiptap {
  outline: none;
  padding: 14px 18px;
  min-height: 100%;
  line-height: 1.7;
  font-size: 15px;
  overflow-wrap: anywhere;
}
.game-rule-dialog .tiptap p {
  margin: 0;
  min-height: 1.7em;
}
.game-rule-dialog .rule-workspace:focus-within {
  border-color: var(--el-color-primary);
}
.game-rule-dialog .rule-count {
  float: left;
  line-height: 32px;
  color: var(--el-text-color-secondary);
}
</style>
