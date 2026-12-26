import { Node } from "@tiptap/vue-3";
import { operatorApi } from "./operator";
import { adImagePath } from "./rich-text";

/** 编辑器仅保存站内路径。草稿预览通过管理会话加载，避免将会话信息或 Base64 写入 HTML。 */
export const adImage = Node.create({
  name: "adImage",
  inline: true,
  group: "inline",
  atom: true,
  draggable: true,
  addAttributes() {
    return { src: { default: null } };
  },
  parseHTML() {
    return [
      {
        tag: "img[src]",
        getAttrs: (el) =>
          adImagePath.test(el.getAttribute("src")) ? {} : false,
      },
    ];
  },
  renderHTML({ node }) {
    return ["img", { src: node.attrs.src }];
  },
  addNodeView() {
    return ({ node }) => {
      const dom = document.createElement("img");
      dom.alt = "加载广告图片…";
      const id = adImagePath.exec(node.attrs.src)?.[1];
      if (id)
        operatorApi("previewAdImage", { id })
          .then(({ image }) => {
            dom.src = "data:image/webp;base64," + image;
            dom.alt = "广告图片";
          })
          .catch(() => {
            dom.alt = "图片加载失败";
          });
      return { dom };
    };
  },
});

/** 文件在提交前先检查体积，最终以服务端解码结果为准。 */
export async function uploadAdImage(file) {
  if (!file.size || file.size > 5 * 1024 * 1024)
    throw new Error("请选择不超过 5 MB 的图片");
  const image = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(",")[1]);
    reader.onerror = () => reject(new Error("读取图片失败"));
    reader.readAsDataURL(file);
  });
  const { src } = await operatorApi("uploadAdImage", { image });
  if (!adImagePath.test(src)) throw new Error("图片地址无效");
  return src;
}
