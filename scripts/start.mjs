import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * 从目标端目录加载环境并启动对应 npm 脚本。
 * development 使用 dev；production 前端使用 preview，服务器使用 start。
 * preview 是本地生产构建预览，正式前端托管仍交给统一部署环境。
 */
function start() {
  const lottery = process.argv[2] === 'lottery';
  const target = lottery ? 'server' : process.argv[2];
  const mode = process.argv[3] || 'development';
  if (!['client', 'admin', 'server'].includes(target)) throw new Error('启动目标必须为 client、admin 或 server。');
  if (!['development', 'production'].includes(mode)) throw new Error('环境必须为 development 或 production。');
  const source = join(root, target);
  const manifest = join(source, 'package.json');
  if (!existsSync(manifest)) throw new Error(`${target}/ 尚未实现，缺少 package.json。`);
  const pkg = JSON.parse(readFileSync(manifest, 'utf8'));
  // 仓库生产启动器使用 .env.production，发布包直接 npm start 使用 .env。
  const command = mode === 'development'
    ? (lottery ? 'dev:lottery' : 'dev')
    : target === 'server' ? (lottery ? 'start:lottery:production' : 'start:production') : 'preview';
  if (!pkg.scripts?.[command]) throw new Error(`${target}/package.json 未定义 ${command} 脚本。`);
  const envFile = join(source, `.env.${mode}`);
  if (!existsSync(envFile)) throw new Error(`缺少 ${envFile}，请从对应 .example 复制。`);
  if (typeof process.loadEnvFile !== 'function') throw new Error('启动脚本需要 Node.js 20.12+，请切换 Node 版本。');
  if (mode === 'production' && target !== 'server' && !existsSync(join(source, 'dist', 'index.html'))) {
    throw new Error(`${target}/dist/index.html 不存在，请先执行对应 release 脚本。`);
  }
  // 由 Node 加载 env，兼容 Windows；已有进程环境变量优先，不自行执行配置内容。
  if (target !== 'server' || mode === 'development') process.loadEnvFile(envFile);
  process.env.NODE_ENV = mode;
  const args = ['run', command];
  if (target !== 'server') args.push('--', '--mode', mode);
  console.log(`启动 ${process.argv[2]}（${mode}），环境文件：${envFile}`);
  const child = spawn(process.platform === 'win32' ? 'npm.cmd' : 'npm', args, {
    cwd: source, stdio: 'inherit', env: process.env, shell: process.platform === 'win32',
  });
  child.on('error', error => { console.error(`启动失败：${error.message}`); process.exitCode = 1; });
  child.on('exit', (code, signal) => { process.exitCode = code ?? (signal === 'SIGINT' ? 130 : 1); });
  // Ctrl+C 同步结束子进程，避免仅关闭包装脚本而遗留服务。
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { child.kill(signal); });
}

try { start(); } catch (error) { console.error(`启动失败：${error.message}`); process.exitCode = 1; }
