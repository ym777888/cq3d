<script setup lang="ts">
/** 纯文本保持原样，富文本只渲染后台编辑器支持的排版元素。 */
import { computed } from "vue";
import createDOMPurify from "dompurify";

// 只有奖励弹窗启用图片，且仅允许本站广告图片接口。
const purifier = createDOMPurify();
purifier.addHook?.("uponSanitizeAttribute", (node, attr) => {
  if (attr.attrName === "src") {
    attr.keepAttr =
      node.nodeName === "IMG" &&
      /^\/api\/ad-images\/[a-f0-9]{64}\.webp$/.test(attr.attrValue);
    return;
  }
  if (attr.attrName !== "style") return;
  const style = (node as HTMLElement).style;
  const safe: string[] = [];
  if (
    (node.nodeName === "P" || node.nodeName === "H3") &&
    /^(left|center|right|justify)$/.test(style?.textAlign)
  )
    safe.push("text-align:" + style.textAlign);
  if (node.nodeName === "SPAN" && style) {
    if (/^rgb\(\d{1,3}, ?\d{1,3}, ?\d{1,3}\)$/.test(style.color))
      safe.push("color:" + style.color);
    if (/^(?:1[2-9]|2\d|3[0-6])px$/.test(style.fontSize))
      safe.push("font-size:" + style.fontSize);
  }
  attr.attrValue = safe.join(";");
  attr.keepAttr = safe.length > 0;
});

const props = defineProps<{ value: string; allowImages?: boolean }>();
const prefix = "<!--cq3d:rich-->";
const rich = computed(() =>
  props.value.startsWith(prefix)
    ? purifier.sanitize(props.value.slice(prefix.length), {
        ALLOWED_TAGS: [
          "span",
          "p",
          "br",
          "strong",
          "em",
          "u",
          "s",
          "h3",
          "ul",
          "ol",
          "li",
          ...(props.allowImages ? ["img"] : []),
        ],
        ALLOWED_ATTR: props.allowImages
          ? ["start", "style", "src"]
          : ["start", "style"],
        ALLOW_DATA_ATTR: false,
        ALLOW_ARIA_ATTR: false,
      })
    : null,
);
</script>

<template>
  <p v-if="rich === null" class="plain">{{ value }}</p>
  <div v-else class="formatted" v-html="rich"></div>
</template>

<style scoped>
.plain,
.formatted {
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}
.formatted :deep(img) {
  max-width: 100%;
  height: auto;
  vertical-align: middle;
}
.formatted :deep(p) {
  margin: 0;
  min-height: 1.5em;
}
.formatted :deep(ol),
.formatted :deep(ul) {
  padding-left: 1.7em;
}
.formatted :deep(ol) {
  list-style: decimal;
}
.formatted :deep(ul) {
  list-style: disc;
}
</style>
