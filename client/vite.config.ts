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

/** 按模式读取客户端独立环境；前端公开变量不得包含数据库密码或凭证。 */
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "VITE_");
  // 同源代理承载 HttpOnly 会话，初始化标记只由管理端回环连接生成。
  const proxy = {
    "/api": {
      ws: true,
      target: env.VITE_API_PROXY || "http://127.0.0.1:3000",
      headers: { "x-local-setup": "denied" },
    },
  };
  return {
    plugins: [vue()],
    build: {
      rollupOptions: {
        output: {
          // 烧瓶角标可独立替换，其他资源保留默认的内容哈希。
          assetFileNames: (asset) =>
            asset.names.includes("flask.png")
              ? "assets/flask.png"
              : "assets/[name]-[hash][extname]",
        },
      },
    },
    base: env.VITE_BASE_PATH || "./",
    server: {
      host: env.VITE_HOST || "0.0.0.0",
      port: port(env.VITE_PORT, 5173),
      strictPort: true,
      proxy,
    },
    preview: {
      host: env.VITE_PREVIEW_HOST || "127.0.0.1",
      port: port(env.VITE_PREVIEW_PORT, 4173),
      strictPort: true,
      proxy,
    },
  };
});
