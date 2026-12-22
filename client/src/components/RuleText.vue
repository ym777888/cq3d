<script setup lang="ts">
/** 纯文本保持原样，富文本只渲染后台编辑器支持的排版元素。 */
import { computed } from "vue";
import createDOMPurify from "dompurify";

// 独立过滤器不影响其他页面。仅保留文字样式，禁用任意布局与资源引用。
const purifier = createDOMPurify();
purifier.addHook?.("uponSanitizeAttribute", (node, attr) => {
  if (attr.attrName !== "style") return;
  const style = (node as HTMLElement).style;
  const safe: string[] = [];
  if (node.nodeName === "SPAN" && style) {
    if (/^rgb\(\d{1,3}, ?\d{1,3}, ?\d{1,3}\)$/.test(style.color))
      safe.push("color:" + style.color);
    if (/^(?:1[2-9]|2\d|3[0-6])px$/.test(style.fontSize))
      safe.push("font-size:" + style.fontSize);
  }
  attr.attrValue = safe.join(";");
  attr.keepAttr = safe.length > 0;
});

const props = defineProps<{ value: string }>();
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
        ],
        ALLOWED_ATTR: ["start", "style"],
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
