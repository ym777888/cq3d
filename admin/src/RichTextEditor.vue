<script setup>
/** 公告和规则共用的富文本编辑区。每个实例独立管理选区、撤销历史和初始纯文本。 */
import { ref, computed, nextTick } from "vue";
import { ElColorPicker, ElMessage } from "element-plus";
import { EditorContent, useEditor } from "@tiptap/vue-3";
import { TextStyle, Color, FontSize } from "@tiptap/extension-text-style";
import TextAlign from "@tiptap/extension-text-align";
import StarterKit from "@tiptap/starter-kit";
import { RefreshLeft, RefreshRight } from "@element-plus/icons-vue";

import { adImage, uploadAdImage } from "./ad-image";
import { inspectSource, richPrefix as prefix } from "./rich-text";
const props = defineProps({
  initial: { type: String, default: "" },
  label: { type: String, required: true },
  readonly: Boolean,
  allowSource: Boolean,
  allowImages: Boolean,
});
const raw = props.initial;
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
const sourceMode = ref(false);
const sourceInput = ref(null);
const source = ref("");
const beforeEdit = ref("");
const sourceChanged = computed(
  () => sourceMode.value && source.value !== beforeEdit.value,
);
const fileInput = ref(null);
const uploading = ref(false);
const parsed = computed(() => inspectSource(source.value, props.allowImages));
// 保留源码原文，直到用户在可视区继续修改，避免仅切换模式就重新排版。
const markup = ref(raw.startsWith(prefix) ? raw.slice(prefix.length) : null);
const editor = useEditor({
  editable: !props.readonly,
  content,
  parseOptions: { preserveWhitespace: "full" },
  extensions: [
    // 公告可切换分类，保留已插入的节点以便改回广告或手动删除。
    ...(props.allowSource || props.allowImages ? [adImage] : []),
    TextStyle,
    Color,
    FontSize,
    TextAlign.configure({ types: ["heading", "paragraph"] }),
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
    // 粘贴外部文档时忽略不支持的字号和颜色，避免整篇内容无法保存。
    transformPastedHTML(html) {
      const template = document.createElement("template");
      template.innerHTML = html;
      if (!props.allowImages)
        template.content.querySelectorAll("img").forEach((img) => img.remove());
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
      "aria-label": props.label,
      role: "textbox",
      "aria-multiline": "true",
    },
  },
  onUpdate: () => {
    markup.value = null;
    dirty.value = true;
  },
});

/** 上传期间锁住当前插入位置，源码区与可视区均插入同一个站内地址。 */
async function insertImage(event) {
  const input = event.target;
  const file = input.files?.[0];
  input.value = "";
  if (!file || uploading.value || !props.allowImages) return;
  const doc = editor.value;
  const area = sourceInput.value;
  const position = area ? [area.selectionStart, area.selectionEnd] : null;
  uploading.value = true;
  if (!area) doc.setEditable(false, false);
  try {
    const src = await uploadAdImage(file);
    if (doc.isDestroyed || !props.allowImages) return;
    if (area) {
      area.setRangeText(
        '<img src="' + src + '">',
        position[0],
        position[1],
        "end",
      );
      source.value = area.value;
      area.focus();
    } else {
      doc
        .chain()
        .focus()
        .insertContent({ type: "adImage", attrs: { src } })
        .run();
    }
  } catch (e) {
    ElMessage.error(e.message);
  } finally {
    uploading.value = false;
    if (!area && !doc.isDestroyed) doc.setEditable(true, false);
  }
}

/** 在源码和可视编辑之间同步当前草稿，不向用户暴露内部存储标记。 */
function toggleSource() {
  const doc = editor.value;
  if (!sourceMode.value) {
    beforeEdit.value = source.value = markup.value ?? doc.getHTML();
    sourceMode.value = true;
    nextTick(() => sourceInput.value?.focus());
    return;
  }
  if (sourceChanged.value) {
    const result = parsed.value;
    if (result.error) return ElMessage.warning(result.error);
    doc.commands.setContent(result.html, {
      emitUpdate: false,
      parseOptions: { preserveWhitespace: "full" },
    });
    markup.value = source.value;
    dirty.value = true;
  }
  sourceMode.value = false;
}

/** 未修改的旧文本按原值返回，源码模式可直接提交，保存失败仍保留输入。 */
function read() {
  if (sourceChanged.value) {
    if (parsed.value.error) throw new Error(parsed.value.error);
    return parsed.value.text.trim() || parsed.value.hasImage
      ? prefix + source.value
      : "";
  }
  const doc = editor.value;
  const hasImage = props.allowSource && doc?.getHTML().includes("<img ");
  if (hasImage && !props.allowImages)
    throw new Error("首页公告不支持图片，请删除图片或改为广告");
  if (!dirty.value) return raw;
  return doc.state.doc.textContent.trim() || hasImage
    ? prefix + (markup.value ?? doc.getHTML())
    : "";
}
const length = computed(() =>
  sourceMode.value
    ? parsed.value.text.length
    : editor.value?.state.doc.textContent.length || 0,
);
defineExpose({ read, dirty, length, uploading });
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

const alignments = [
  ["左对齐", "left"],
  ["居中", "center"],
  ["右对齐", "right"],
  ["两端对齐", "justify"],
];
const tools = [
  ["标题", "heading", "toggleHeading", { level: 3 }],
  ["加粗", "bold", "toggleBold"],
  ["斜体", "italic", "toggleItalic"],
  ["下划线", "underline", "toggleUnderline"],
  ["删除线", "strike", "toggleStrike"],
  ["无序列表", "bulletList", "toggleBulletList"],
  ["有序列表", "orderedList", "toggleOrderedList"],
];
</script>
<template>
  <div class="rule-workspace">
    <div
      v-if="editor && !readonly"
      class="rule-tools"
      role="toolbar"
      aria-label="文本格式"
      @mousedown.prevent
    >
      <el-button
        v-if="allowSource"
        :disabled="uploading"
        type="primary"
        text
        bg
        :aria-pressed="sourceMode"
        @click="toggleSource"
        >{{ sourceMode ? "返回富文本" : "HTML 源码" }}</el-button
      >
      <template v-if="allowImages">
        <input
          hidden
          ref="fileInput"
          type="file"
          accept="image/jpeg,image/png,image/webp"
          @change="insertImage"
        />
        <el-button
          type="primary"
          text
          bg
          :loading="uploading"
          @click="fileInput.click()"
          >上传图片</el-button
        >
      </template>
      <template v-if="!sourceMode && !uploading">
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
          v-for="[label, align] in alignments"
          :key="align"
          text
          :aria-pressed="editor.isActive({ textAlign: align })"
          :type="editor.isActive({ textAlign: align }) ? 'primary' : 'default'"
          :bg="editor.isActive({ textAlign: align })"
          @click="editor.chain().focus().setTextAlign(align).run()"
          >{{ label }}</el-button
        >
        <el-button
          text
          @click="
            editor
              .chain()
              .focus()
              .unsetTextAlign()
              .unsetAllMarks()
              .clearNodes()
              .run()
          "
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
      </template>
    </div>
    <textarea
      v-if="sourceMode"
      ref="sourceInput"
      v-model="source"
      class="html-source"
      :readonly="uploading"
      :aria-label="label + ' HTML 源码'"
      spellcheck="false"
      autocapitalize="off"
      autocomplete="off"
    />
    <EditorContent v-show="!sourceMode" :editor="editor" class="rule-content" />
  </div>
</template>
<style>
.rule-workspace {
  display: flex;
  flex-direction: column;
  min-height: 0;
  flex: 1;
  min-width: 0;

  border: 1px solid var(--el-border-color);
  border-radius: 7px;
  overflow: hidden;
}
.rule-workspace .rule-tools {
  display: flex;
  flex-wrap: wrap;
  padding: 5px;
  background: #f5f8fc;
  border-bottom: 1px solid var(--el-border-color-light);
  max-height: 40%;
  overflow: auto;
}
.rule-workspace .rule-size {
  width: 104px;
}
.rule-workspace .rule-color {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin: 0 10px;
  font-size: 14px;
}
.rule-workspace .rule-tools .el-button {
  margin: 0;
  padding: 7px 10px;
}
.rule-workspace .html-source {
  flex: 1;
  min-height: 0;
  border: 0;
  outline: none;
  resize: none;
  padding: 14px 18px;
  color: var(--el-text-color-primary);
  background: var(--el-fill-color-blank);
  font:
    14px/1.65 ui-monospace,
    monospace;
  tab-size: 2;
}
.rule-workspace .rule-content {
  flex: 1;
  overflow: auto;
}
.rule-workspace .tiptap {
  outline: none;
  padding: 14px 18px;
  min-height: 100%;
  line-height: 1.7;
  font-size: 15px;
  overflow-wrap: anywhere;
}
.rule-workspace .tiptap img {
  max-width: 100%;
  height: auto;
  vertical-align: middle;
}
.rule-workspace .tiptap img.ProseMirror-selectednode {
  outline: 2px solid var(--el-color-primary);
}
.rule-workspace .tiptap p {
  margin: 0;
  min-height: 1.7em;
}
.rule-workspace:focus-within {
  border-color: var(--el-color-primary);
}
</style>
