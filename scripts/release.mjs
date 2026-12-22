import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, mkdirSync, cpSync, renameSync, rmSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
// 两个服务独立启动，共用源码、锁文件、迁移及发布目录。
const requested = process.argv[2];
const target = requested === 'lottery' ? 'server' : requested;

/**
 * 构建指定端并生成独立发布目录；构建与暂存成功前保留上一份产物。
 * 仅打包本地文件，不执行 FTP 上传或远程服务重启。
 */
function release() {
  if (!['client', 'admin', 'server'].includes(target)) {
    throw new Error('用法：node scripts/release.mjs <client|admin|server|lottery>');
  }
  const source = join(root, target);
  const manifest = join(source, 'package.json');
  if (!existsSync(manifest)) {
    throw new Error(`${target}/ 尚未实现，缺少 package.json，未生成发布产物。`);
  }
  const pkg = JSON.parse(readFileSync(manifest, 'utf8'));
  if (!pkg.scripts?.build) throw new Error(`${target}/package.json 必须定义 build 脚本。`);

  // Windows 通过命令处理器运行 npm.cmd；参数固定，不拼接外部输入。
  const result = spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', 'build'], {
    cwd: source,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${target} 构建失败，保留原发布目录。`);
  const dist = join(source, 'dist');
  if (!existsSync(dist)) throw new Error(`${target}/dist 不存在，保留原发布目录。`);

  // 防止构建成功但缺少启动器或工作进程的包覆盖可用版本。
  if (target === 'server') {
    if (!pkg.scripts.start || !pkg.scripts['start:lottery']) {
      throw new Error('server/package.json 缺少 start 或 start:lottery 启动命令。');
    }
    for (const entry of ['index.js', 'lottery.js', 'lottery-worker.js']) {
      if (!existsSync(join(dist, entry))) throw new Error(`server/dist 缺少 ${entry}，保留原发布目录。`);
    }
  }

  const ftp = join(root, 'ftp');
  const destination = join(ftp, target);
  const staging = join(ftp, `.staging-${target}-${process.pid}`);
  const previous = join(ftp, `.previous-${target}-${process.pid}`);
  mkdirSync(ftp, { recursive: true });
  try {
    mkdirSync(staging);
    if (target !== 'server') {
      cpSync(dist, staging, { recursive: true });
    } else {
      cpSync(dist, join(staging, 'dist'), { recursive: true });
      cpSync(manifest, join(staging, 'package.json'));
      for (const name of ['package-lock.json', 'npm-shrinkwrap.json', '.env.example', '.env.development.example', '.env.production.example']) {
        const file = join(source, name);
        if (existsSync(file)) cpSync(file, join(staging, name));
      }
      const migrations = join(root, 'database', 'migrations');
      // 生产包始终只带一份可重复执行的升级入口。
      const schemaDir = join(staging, 'database', 'migrations');
      mkdirSync(schemaDir, { recursive: true });
      for (const name of ['cq3d.sql', 'README.md']) {
        cpSync(join(migrations, name), join(schemaDir, name));
      }
    }
    // 以目录替换清理旧哈希资源，避免新旧版本混用；替换失败时恢复旧版本。
    if (existsSync(destination)) renameSync(destination, previous);
    try {
      renameSync(staging, destination);
    } catch (error) {
      if (existsSync(previous)) renameSync(previous, destination);
      throw error;
    }
    rmSync(previous, { recursive: true, force: true });
    console.log(`\n发布文件已生成：${destination}`);
    if (requested === 'lottery') console.log('部署后在服务端发布目录运行 npm run start:lottery 启动开奖服务。');
    console.log('仅生成本地产物，未上传到远程服务器。');
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

try {
  release();
} catch (error) {
  console.error(`\n发布失败：${error.message}`);
  process.exitCode = 1;
}
