import { defineConfig, loadEnv } from "vite";
import vue from "@vitejs/plugin-vue";

/** 校验环境端口，配置错误时明确终止而不是自动切换到其他端口。 */
function port(value: string | undefined, fallback: number): number {
  const parsed = value === undefined ? fallback : Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
    throw new Error(`环境端口无效：${value}`);
  }
  return parsed;
}

/** 按模式读取管理端独立环境；前端公开变量不得包含数据库密码或凭证。 */
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "VITE_");
  // 同源代理承载 HttpOnly 会话，初始化标记只由管理端回环连接生成。
  const proxy = {
    "/api": {
      target: env.VITE_API_PROXY || "http://127.0.0.1:3000",
      configure(server: any) {
        server.on("proxyReq", (request: any, source: any) => {
          request.removeHeader("x-local-setup");
          if (
            ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(
              source.socket.remoteAddress,
            ) &&
            source.headers.origin === "http://" + source.headers.host
          )
            request.setHeader("x-local-setup", "allowed");
        });
      },
    },
  };
  return {
    plugins: [vue()],
    // 按依赖边界拆包，使图表和表单组件可独立缓存。
    build: {
      rollupOptions: {
        output: {
          manualChunks(id) {
            // 富文本依赖仅在首次打开规则弹窗时加载。
            if (id.includes("/@tiptap/") || id.includes("/node_modules/prosemirror-"))
              return "rule-editor";
            if (id.includes("/zrender/")) return "canvas";
            if (id.includes("/echarts/")) return "charts";
            if (id.includes("/element-plus/es/components/")) return "elements";
            if (id.includes("/node_modules/")) return "vendor";
          },
        },
      },
    },
    base: env.VITE_BASE_PATH || "./",
    server: {
      host: env.VITE_HOST || "0.0.0.0",
      port: port(env.VITE_PORT, 5174),
      strictPort: true,
      proxy,
    },
    preview: {
      host: env.VITE_PREVIEW_HOST || "127.0.0.1",
      port: port(env.VITE_PREVIEW_PORT, 4174),
      strictPort: true,
      proxy,
    },
  };
});
