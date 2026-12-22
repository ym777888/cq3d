# CQ3D 远程部署

适用于一台使用 systemd 的 Linux 服务器，示例使用 Bash、Nginx、两个 HTTPS 域名和已有 MySQL。仅迁移开奖服务时只需上传 server，完成环境配置、数据库版本检查及开奖实例交接，跳过站点和 API 安装。若要让开奖和 API 分别部署在两台主机，两台都需要 server 包和同一个数据库的访问权限，分别只启动对应服务。

## 1. 本地打包和上传

在仓库根目录执行。已有各端依赖时可跳过 npm ci。将 SSH 目标换成自己的部署账号及主机，先核实主机指纹。下例使用独立暂存目录。

```bash
(cd client && npm ci)
(cd admin && npm ci)
(cd server && npm ci)
./release-client.sh && ./release-admin.sh && ./release-lottery.sh
```

确认三个构建都成功后上传。release-server 和 release-lottery 任选一个即可。只更新开奖服务时将 scp 的三个来源改成 ftp/server。

```bash
remote=deploy@server.example.com
stage=cq3d-$(date +%Y%m%d%H%M%S)
ssh "$remote" "mkdir -m 700 ~/$stage"
scp -r ftp/client ftp/admin ftp/server "$remote:$stage/"
echo "$stage"
```

## 2. 远程安装

以下在远端用部署账号执行，需 sudo 权限。准备系统级安装的受支持 Node.js LTS（项目最低 20.12）、npm、MySQL 客户端。如需部署站点，准备 Nginx、已解析的域名和对应证书。示例假设 Node 位于 /usr/bin/node，以 command -v node 为准。运行账号需要能访问数据库和已配置的开奖接口。

```bash
node -v
command -v node
stage=替换为上一步输出的目录名
cd "$HOME/$stage"
id cq3d >/dev/null 2>&1 || sudo useradd --system --no-create-home --shell /usr/sbin/nologin cq3d
sudo install -d -m 755 /srv/cq3d /srv/cq3d/releases
release=/srv/cq3d/releases/$stage
sudo mkdir "$release"
sudo cp -R server "$release/"
# 只有全站部署时执行下一行
sudo cp -R client admin "$release/"
sudo chown -R cq3d:cq3d "$release/server"
sudo chmod 750 "$release/server"
sudo install -d -m 700 -o cq3d -g cq3d /var/cache/cq3d
(cd /srv/cq3d && sudo -u cq3d npm --prefix "$release/server" ci --omit=dev --cache /var/cache/cq3d)
```

## 3. 数据库与环境

使用现有库时先备份，核对目标库、服务器版本和迁移版本。库名必须为 cq3d。新库建议使用 MySQL 8.4，项目首次建库要求 MySQL 8.0.16 以上。部分业务 SQL 用到 FOR SHARE，旧版 5.7 即使已升级到结构版本 20，也不能据此判断下单与结算兼容。不要直接在生产库试单。

```bash
mysql -h DB_HOST -u DB_USER -p cq3d -e 'SELECT VERSION(), DATABASE(), MAX(version_no) FROM schema_versions'
```

已有版本 20 的库无需重跑迁移。新库先由数据库管理员创建 utf8mb4 的 cq3d 数据库。空库或需要升级的旧库在维护窗口按[迁移说明](../database/migrations/README.md)执行唯一 SQL，遇错停止。数据库维护账号与应用账号分开。

```bash
mysql -h DB_HOST -u MIGRATION_USER -p cq3d < "$HOME/$stage/server/database/migrations/cq3d.sql"
```

两进程共用受保护的环境文件，存放在发布目录外。首次创建时复制示例，后续部署保留原文件。

```bash
sudo install -d -m 750 -o root -g cq3d /etc/cq3d
if ! sudo test -e /etc/cq3d/server.env; then
  sudo install -m 640 -o root -g cq3d "$HOME/$stage/server/.env.production.example" /etc/cq3d/server.env
fi
sudoedit /etc/cq3d/server.env
```

- NODE_ENV 使用 production。API 绑定 127.0.0.1，PORT 使用 3000。
- DATABASE_URL 使用 MySQL TCP 连接，指向实际 cq3d 库，用户名和密码中的特殊字符做 URL 编码。远程数据库使用受保护的内网连接，限制数据库入站来源。
- DRAW_API_KEY 必须与原库加密接口时使用的值完全一致，两个进程均要配置。仅在全新部署且没有既有加密接口时新建 32 字节随机值并按 Base64 保存，另行安全备份。不要把值写入脚本、命令行参数或项目文档。
- 正式接口不需要 BYW_TRIAL_TOKEN。在宝塔等面板中将运行目录设为含 package.json 的 server 发布目录，将配置保存为该目录下的 .env。npm start 和 npm run start:lottery 显式加载 .env，文件缺失时启动失败，保留外部变量。以下 systemd 单元改用独立配置文件，通过 [Node --env-file](https://nodejs.org/api/cli.html#--env-filefile) 显式加载，不再读取当前目录 .env。

仅在新库没有管理员时执行一次。密码从标准输入传递。

```bash
read -r -p '管理员账号 ' login
read -r -s -p '管理员密码 ' secret
echo
printf '%s' "$secret" | sudo -u cq3d /usr/bin/node --env-file=/etc/cq3d/server.env "$release/server/dist/operator.js" "$login"
unset secret
```

## 4. 独立启动和交接

将以下内容保存为 /etc/systemd/system/cq3d@.service。分别使用 lottery 和 index 两个实例，执行各自目录的启动文件。开奖服务使用 lottery.js 启动器，避免直接守护 lottery-worker.js。相关配置见 [systemd 服务说明](https://man7.org/linux/man-pages/man5/systemd.service.5.html)。

```ini
[Unit]
Description=CQ3D %i
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=cq3d
Group=cq3d
WorkingDirectory=/srv/cq3d/%i/server
ExecStart=/usr/bin/node --env-file=/etc/cq3d/server.env dist/%i.js
Restart=on-failure
RestartSec=5
TimeoutStopSec=45
UMask=0027

[Install]
WantedBy=multi-user.target
```

首次部署时建立独立版本链接。切换前记录旧实例位置和版本。若本机 VS Code 或另一台主机还在运行同一数据库的开奖服务，先停止旧开奖启动器及其自动重启机制，确认已退出，再启动新实例。同库只允许一份开奖服务。交接期间暂停受理新投注。

```bash
sudo systemctl daemon-reload
sudo ln -s "$release" /srv/cq3d/lottery
sudo systemctl enable --now cq3d@lottery
sudo journalctl -u cq3d@lottery -n 30 --no-pager
```

看到开奖服务已启动且没有重复实例或数据库报错后，全站首次部署再执行以下命令。仅迁移开奖服务且现有 API 已是相同版本时，无需重启 API。

```bash
sudo ln -s "$release" /srv/cq3d/index
sudo ln -s "$release" /srv/cq3d/web
sudo systemctl enable --now cq3d@index
sudo journalctl -u cq3d@index -n 30 --no-pager
```

## 5. HTTPS 站点及聊天室

在 Nginx 的 http 上下文中配置以下内容。示例证书需覆盖两个域名。只公开 client 和 admin 静态目录，禁止把整个发布目录作为网站根目录。两个站点保留同源 /api/ 路径。聊天室 /api/room/live 还须转发升级头和原始 Host，见 [Nginx WebSocket 文档](https://nginx.org/en/docs/http/websocket.html)。

```nginx
map $http_upgrade $cq3d_connection {
    default upgrade;
    '' close;
}
map $host $cq3d_site {
    default client;
    admin.example.com admin;
}
server {
    listen 443 ssl;
    server_name app.example.com admin.example.com;
    ssl_certificate /etc/nginx/ssl/fullchain.pem;
    ssl_certificate_key /etc/nginx/ssl/privkey.pem;
    root /srv/cq3d/web/$cq3d_site;
    index index.html;
    location / { try_files $uri $uri/ /index.html; }
    location /api/ {
        client_max_body_size 25m;
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $http_host;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $cq3d_connection;
        proxy_set_header X-Forwarded-For "";
        proxy_read_timeout 120s;
    }
}
```

执行 `sudo nginx -t && sudo systemctl reload nginx`。确认 Nginx 账号能读取静态文件。只允许必要的入口，应用端口和数据库端口不直接暴露给公网。当前 Express 未设置信任代理，经过同一 Nginx 的用户会共用部分 IP 限流额度。开放多人使用前应按实际拓扑配置可信代理、覆盖转发头并验证限流。

## 6. 验收、更新和回滚

- 在管理端「开奖服务」核对心跳、启用彩种、已知缺期和最近采集时间。至少观察一次真实开奖。核对客户端和管理端号码一致，聊天室 WebSocket 请求返回 101。验证会员和管理员分别可登录。
- 更新时使用新的 stage 和 release 目录，保留旧版。记录 `readlink /srv/cq3d/lottery` 等链接的原目标。仅更新 API 时换 index 链接并重启 cq3d@index，不改 lottery 链接或删除其依赖目录。更新静态资源时将 web 链接切换到含两个前端的完整发布目录。
- 仅更新开奖服务时执行以下命令。回滚时将 release 指向旧版目录后执行相同步骤，先确认旧代码与当前数据库结构兼容。跨主机回滚先停止新实例再恢复旧实例，避免同时竞争锁。不要通过清库回滚。

```bash
sudo systemctl stop cq3d@lottery
sudo ln -sfnT "$release" /srv/cq3d/lottery
sudo systemctl start cq3d@lottery
sudo journalctl -u cq3d@lottery -n 30 --no-pager
```
