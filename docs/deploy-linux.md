# 在 Linux 上部署 ais-apis2one

以下命令以 Debian / Ubuntu 为例。选择原生 Node.js 或 Docker Compose 中的一种部署方式。两者都默认通过主机的 `127.0.0.1:3060` 提供服务，请勿向公网开放应用端口。

## 下载运行版

安装 Git、OpenSSL 和 curl，拉取 [main 分支](https://github.com/chenxi823/ais-apis2one/tree/main)。即使从 `build-one` 打开本指南，也请使用下方命令下载已打包的 `dist/index.js`。

```bash
sudo apt-get update
sudo apt-get install -y git openssl curl
sudo git clone --single-branch --branch main https://github.com/chenxi823/ais-apis2one.git /opt/ais-apis2one
cd /opt/ais-apis2one
```

## 首次配置

`.env.example` 的 `AUTH_KEY` 留空。以下命令生成两条独立的随机密钥，写入仅 root 可读写的 `.env`，并保留已有配置。

```bash
cd /opt/ais-apis2one
sudo sh -eu <<'EOF'
umask 077
if [ ! -e .env ]; then
  auth=$(openssl rand -hex 32)
  admin=$(openssl rand -hex 32)
  printf "AUTH_KEY=%s\nADMIN_KEY=%s\n" "$auth" "$admin" > .env
fi
EOF
```

在可信终端中用 `sudoedit /opt/ais-apis2one/.env` 查看密钥，妥善存入密码管理器。`AUTH_KEY` 用于客户端调用，`ADMIN_KEY` 用于登录管理面板。其他设置可参考 `.env.example` 逐项添加。不要把密钥写入命令行、访问链接或公开日志。

## 方式一 · Node.js 和 systemd

建议使用 Node.js 24 LTS，最低版本为 22.13。服务文件使用 `/usr/bin/node`，请确认该路径下的版本符合要求。若 Node.js 安装在其他位置，请把下面安装到 `/etc/systemd/system/` 的服务文件中的 `ExecStart` 改成服务账号可以执行的绝对路径。

```bash
/usr/bin/node --version
cd /opt/ais-apis2one
getent group ais-apis2one >/dev/null || sudo groupadd --system ais-apis2one
id -u ais-apis2one >/dev/null 2>&1 || sudo useradd --system --gid ais-apis2one \
  --home-dir /opt/ais-apis2one --no-create-home --shell /usr/sbin/nologin ais-apis2one
sudo install -d -m 700 -o ais-apis2one -g ais-apis2one /opt/ais-apis2one/data
sudo chown root:ais-apis2one .env
sudo chmod 640 .env
sudo install -m 644 deploy/ais-apis2one.service /etc/systemd/system/ais-apis2one.service
sudo systemctl daemon-reload
sudo systemctl enable --now ais-apis2one
sudo systemctl status ais-apis2one --no-pager
```

服务账号可以读取 `.env` 并写入 `data/`。修改配置后运行 `sudo systemctl restart ais-apis2one`。查看最近的日志可运行 `sudo journalctl -u ais-apis2one -n 100 --no-pager`。

## 方式二 · Docker Compose

安装 Docker Engine 和 Compose 插件后执行以下命令。宿主机无需安装 Node.js。

```bash
cd /opt/ais-apis2one
sudo docker compose up -d --build
sudo docker compose ps
```

数据保存在 `ais-apis2one-data` 卷。修改配置后运行 `sudo docker compose up -d`，查看日志可运行 `sudo docker compose logs --tail=100`。删除数据卷会清除已录入的密钥和统计记录。

## 验证服务

在服务器上运行 `curl -fsS http://127.0.0.1:3060/health` 检查进程。健康检查成功后，通过下方任一 HTTPS 入口访问 `/ui`，使用 `ADMIN_KEY` 登录，录入自己的 Google AI Studio API Key。健康检查不会验证上游凭据。

## 远程访问

Caddy 和 Nginx 任选一种。将域名解析到服务器，将示例中的 `proxy.example.com` 替换为真实域名，并放行 TCP 80 和 443。如果只需要私有网络访问，可跳到 Tailscale 一节。

### Caddy

安装 Caddy 后，将 `deploy/Caddyfile.example` 中的站点块加入 `/etc/caddy/Caddyfile`，替换域名并保留其他现有站点。Caddy 会自动申请和续签 HTTPS 证书。

```bash
sudoedit /etc/caddy/Caddyfile
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl reload caddy
```

### Nginx 和 Certbot

以下命令适用于启用 `sites-enabled` 目录的 Nginx。在编辑器中替换 `server_name`，并在最后一条命令中使用相同的域名。等待 HTTPS 配置成功后再登录。

```bash
cd /opt/ais-apis2one
sudo apt-get install -y nginx certbot python3-certbot-nginx
sudo install -m 644 deploy/nginx.conf.example /etc/nginx/sites-available/ais-apis2one
sudoedit /etc/nginx/sites-available/ais-apis2one
sudo ln -s /etc/nginx/sites-available/ais-apis2one /etc/nginx/sites-enabled/ais-apis2one
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx --redirect -d proxy.example.com
```

HTTPS 生效后，打开 `https://proxy.example.com/ui`。仅当应用只能由可信反向代理访问，并且该代理会覆盖或在最右侧追加真实客户端地址时，才将 `.env` 中的 `TRUST_PROXY` 设为 `1`，按相应部署方式重启或更新服务。这样登录限流可区分客户端。

### Tailscale Serve

服务器已加入 Tailscale 网络时，可在私有网络内提供 HTTPS，无需开放公网入站端口。按提示启用 HTTPS，使用命令返回的网址加上 `/ui` 访问。

```bash
sudo tailscale serve --bg http://127.0.0.1:3060
sudo tailscale serve status
```

## 备份数据

数据库和 `.env` 含密钥。以下命令短暂停服，在当前用户的主目录生成受限访问的备份。请将备份加密保存到安全位置，避免提交到 Git。若自定义了 `DB_PATH`，请相应调整备份路径。

### systemd

```bash
(
  set -eu
  umask 077
  cd /opt/ais-apis2one
  sudo systemctl stop ais-apis2one
  trap 'sudo systemctl start ais-apis2one' EXIT
  sudo tar -czf - .env data > "$HOME/ais-apis2one-$(date +%Y%m%d-%H%M%S).tar.gz"
)
```

### Docker Compose

```bash
(
  set -eu
  umask 077
  cd /opt/ais-apis2one
  backup="$HOME/ais-apis2one-$(date +%Y%m%d-%H%M%S)"
  mkdir "$backup"
  sudo cat .env > "$backup/.env"
  sudo docker compose stop
  trap 'sudo docker compose start' EXIT
  sudo docker compose run --rm --no-deps -T --entrypoint tar ais-apis2one \
    -czf - -C /app/data . > "$backup/data.tar.gz"
)
```

## 更新运行版

先完成备份。以下命令在原安装目录更新 `main`，保留本地 `.env` 和持久化数据。

```bash
cd /opt/ais-apis2one
sudo git pull --ff-only
```

- **systemd** 重新安装服务文件并重启。如果调整过 Node.js 路径，请在重启前重新应用该设置。

  ```bash
  sudo install -m 644 deploy/ais-apis2one.service /etc/systemd/system/ais-apis2one.service
  sudo systemctl daemon-reload
  sudo systemctl restart ais-apis2one
  ```

- **Docker Compose** 运行 `sudo docker compose up -d --build`。

再次运行 `curl -fsS http://127.0.0.1:3060/health`，并确认管理面板中的数据完整。
