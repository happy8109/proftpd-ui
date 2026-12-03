# ProFTPD UI

轻量化、面向中文运维与日常办公场景的 **ProFTPD Web 管理面板**，基于 **Node.js (TypeScript / Fastify) + Vue 3 (Vite / Tailwind CSS)** 构建。

重点解决 **Windows 资源管理器访问 FTP 时无法移动目录** 的痛点，同时提供文件与目录树管理、Linux ACL 可视化权限、虚拟用户管理、ProFTPD 核心配置、IP 黑白名单及操作审计日志等一体化能力。

---

## 核心特性

- **文件管理（一体化双栏资源管理器）**
  - 左侧常驻目录树：支持展开浏览，悬停节点即可直接新建子文件夹或设置目录权限。
  - 右侧文件列表：集成路径面包屑、实时筛选、流式多文件上传（带进度条）、流式下载（支持中文文件名）、新建文件/文件夹、重命名、文本在线编辑（`Ctrl+S` 保存，≤ 2MB）、单选/批量删除。
  - **目录树一键移动**：支持单选或批量选中文件与目录，通过目录树弹窗一键移动至目标目录（自动防止移入自身或子目录）。
  - **自动权限对齐**：通过面板新建或上传的文件/目录自动继承父目录属主与默认映射 UID 的 Linux ACL 读写权限；删除或移动其他账号创建的子目录遇到权限不足时自动回退 `sudo` 处理。
  - **可视化权限管理**：直接读取并修改目录的 **Linux ACL（`getfacl` / `setfacl`）**，用「可读写 / 只读 / 禁止访问」直观管理各账号权限与默认继承，并折叠保留传统 `chmod` 修复入口。
- **用户与权限**
  - 基于 ProFTPD `mod_auth_file.c` 管理 `ftpd.passwd` 与 `ftpd.group`，支持虚拟用户新增、编辑、重置密码（SHA-512 `$6$`）、停用/启用、删除（不误删磁盘文件）及自动初始化主目录。
  - 目录访问策略（`/etc/proftpd/conf.d/ui-limits.conf`）：提供「完全控制 / 仅上传（不可删）/ 只读」预设模板，按目录绑定全部或指定用户。
- **FTP 配置**
  - 查看 ProFTPD 运行状态与版本，支持一键语法校验（`proftpd -t`）、重载（`reload`）与重启（`restart`）。
  - 结构化表单管理 `/etc/proftpd/conf.d/custom.conf`：被动端口段 `PassivePorts`、锁定主目录 `DefaultRoot ~`、允许覆盖 `AllowOverwrite`、Windows 中文编码 `UseEncoding utf-8 gbk`、禁用 IPv6、**局域网专项优化**（关闭反向 DNS 解析 `UseReverseDNS off`、关闭登录防时序延迟 `DelayEngine off`、断点续传 `AllowStoreRestart`、`WtmpLog off`、`MaxInstances`、`TimeoutIdle` 及一键填充预设），高级项折叠并支持原始文本编辑。
  - 每次保存自动备份、执行 `proftpd -t` 校验，失败自动回滚、通过后平滑重载。
- **一键安装与初始化向导（Debian / Ubuntu `apt` 系）**
  - 登录后若检测到目标服务器尚未安装 ProFTPD，自动弹出三步式向导（亦可在 **系统设置** 中手动打开）：
    1. **环境检测与安装**：检测 `proftpd`、`acl`、`openssl` 与 `sudo` 状态，支持一键执行 `apt-get` 安装；
    2. **网络环境分支**：询问是否处于无互联网的局域网环境，自动匹配局域网专项优化参数；
    3. **目录权限与启动**：设置 FTP 根目录、被动端口段及可选初始 FTP 客户端连接账号，自动初始化 `setfacl` 默认继承权限、校验配置并启动服务。
- **黑白名单（IP 访问控制）**
  - 基于 ProFTPD `<Limit LOGIN>` 管理 `/etc/proftpd/conf.d/ui-ip-acl.conf`，支持「不限制 / 白名单（仅允许）/ 黑名单（禁止登录）」模式。
  - 图形化表格管理单 IP 与 CIDR 网段，支持单条规则 **启用/停用**、备注及白名单防误锁校验。
- **操作日志**
  - 独立审计日志页面，记录时间、操作人、**来源 IP**、动作、详情与结果，支持每页 15 条翻页与一键清空。
- **安全与系统设置**
  - 统一通过 SSH / SFTP 协议管理目标主机：**远程管理填写服务器 IP，同机部署直接填写 `127.0.0.1`**，架构极简零重复代码。
  - 管理员登录态采用 `JWT + HttpOnly Cookie`，密码 `scrypt` 加盐哈希，SSH/sudo 凭据使用 `AES-256-GCM` 加密存储，支持登录接口防爆破限流。
  - 所有文件操作强制校验根目录白名单沙箱，严防路径穿越。

---

## 技术栈

| 层级 | 技术选型 | 说明 |
| :--- | :--- | :--- |
| **后端** | Node.js (v18+) + TypeScript + Fastify | 轻量高性能，生产模式单进程单端口同时托管前端静态资源 |
| **前端** | Vue 3 + Vite + TypeScript + Tailwind CSS + Lucide | 响应式 SPA，布局紧凑无跳动 |
| **主机通信** | `ssh2` (SSH + SFTP) | 执行受控运维命令与大文件流式传输（同时支持远程与本机 `127.0.0.1`） |
| **本地存储** | 加密 JSON 文件（`data/`） | 零原生 C++ 编译依赖，跨平台兼容 Windows 与 Linux ARM64/x64 |

---

## 目录结构

```text
proftpd-ui/
├── deploy/                        # 生产部署模板
│   ├── ecosystem.config.cjs       # PM2 进程管理配置
│   ├── proftpd-ui.service         # systemd 服务单元配置
│   └── sudoers.example            # 非 root 运行时的免密 sudo 示例
├── docs/
│   └── DEVELOPMENT.md             # 架构与接口开发文档
├── server/                        # Node.js + Fastify 后端
│   ├── src/
│   │   ├── drivers/               # HostDriver 接口与 SshDriver 实现
│   │   ├── routes/                # auth / files / proftpd / users / settings 路由
│   │   ├── services/              # 配置、用户、Limit、IP ACL、Linux ACL、存储服务
│   │   ├── utils/                 # 加密哈希与路径沙箱/Shell 转义工具
│   │   ├── index.ts               # 服务入口与静态资源托管
│   │   └── types.ts               # 核心类型定义
│   └── package.json
├── web/                           # Vue 3 + Vite 前端
│   ├── src/
│   │   ├── api/                   # REST API 客户端封装
│   │   ├── components/            # FolderTreeNode / PermissionsModal / ProftpdSetupWizardModal
│   │   ├── layouts/               # AppLayout 居中一体化布局
│   │   ├── router/                # 路由与鉴权守卫
│   │   └── views/                 # Files / Users / Config / IpAcl / AuditLogs / Settings / Login
│   └── package.json
├── data/                          # 运行时凭据、设置与审计日志（已加入 .gitignore）
├── .env.example                   # 环境变量配置文件模板（复制为 .env 使用）
├── package.json                   # 根目录快捷脚本
└── README.md
```

---

## 快速开始

### 1. 环境要求

- 本地或服务器安装 **Node.js `v18+`**
- 目标 FTP 服务器已安装 **ProFTPD**（推荐 `1.3.x`，启用 `mod_auth_file.c`）、**OpenSSH Server**、**`acl`**（`getfacl` / `setfacl`）及 **`openssl`**

### 2. 安装与启动（本地运行 / 远程管理）

```bash
# 1. 安装前后端依赖（基于 npm workspaces，一条标准命令同时安装）
npm install

# 2. 构建后端与前端
npm run build

# 3. 启动服务（首次运行会自动从 .env.example 生成 .env，默认监听 3001）
npm start
```

打开浏览器访问 `http://127.0.0.1:3001`：
1. 首次访问引导创建管理员账号密码；
2. 进入 **系统设置**，填写目标 FTP 服务器的 SSH IP（如 `192.168.9.138`）、端口、用户名、密钥或密码，以及允许管理的 **FTP 根目录白名单**（如 `/srv/ftp` 或 `/home/user/FTP`）；
3. 点击 **测试连接** 确认连通后点击 **保存设置**，即可开始使用全部功能。

#### 开发模式（热重载）

```bash
npm run dev:server   # 后端监听 3001
npm run dev:web      # 前端 Vite 监听 5173（自动代理 /api 至 3001）
```

---

## 同机部署至 FTP 服务器（Linux / PM2 或 systemd）

当服务部署在 ProFTPD 同一台 Linux 服务器（x86_64 或 ARM64，任意目录如 `~/app/proftpd-ui` 或 `/opt/proftpd-ui`）时：

1. 拉取代码、安装依赖并构建：

```bash
npm install
npm run build
```

2. 选择以下任一方式后台启动（**推荐 PM2**）：

- **方式 A：使用 PM2 启动（推荐，自动适配当前部署路径）**

```bash
pm2 start deploy/ecosystem.config.cjs
pm2 save
# 如需开机自启，按 pm2 startup 输出的提示执行一次即可
pm2 startup
```

常用运维命令：`pm2 status`、`pm2 logs proftpd-ui`、`pm2 restart proftpd-ui`。

- **方式 B：使用 `systemd` 启动**

```bash
sudo cp deploy/proftpd-ui.service /etc/systemd/system/proftpd-ui.service
sudo systemctl daemon-reload
sudo systemctl enable --now proftpd-ui
sudo systemctl status proftpd-ui
```

3. 浏览器访问 `http://<服务器IP>:3001`（端口可在 `.env` 中修改），在 **系统设置** 中将 SSH 服务器 IP 填写为 `127.0.0.1`，配置本机 SSH 账号（或密钥）并保存即可。

> **关于非 root 运行的 sudo 权限**：若 `proftpd-ui.service` 中不希望以 `root` 运行，可将 `User=` 改为普通运维账号，并参考 [deploy/sudoers.example](./deploy/sudoers.example) 配置受控免密 `sudo`。

---

## 配置与环境变量

首次启动服务时若项目根目录下不存在 `.env`，程序会自动从 `.env.example` 复制生成一份默认 `.env`。修改 `.env` 后重启服务即可生效（`systemd` 或命令行传入的环境变量优先级高于 `.env`）：

```bash
# 例如修改端口为 8080：编辑 .env 将 PORT=3001 改为 PORT=8080 后重启服务
```

| 变量名 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `PORT` | `3001` | Web 服务监听端口 |
| `HOST` | `0.0.0.0` | Web 服务监听地址（仅限本机访问可设为 `127.0.0.1`） |
| `PROFTPD_UI_DATA_DIR` | `<root>/data` | 认证、设置与审计日志存储目录 |
| `LOG_LEVEL` | `info` | Fastify 日志级别 |
| `ADMIN_INIT_USERNAME` | `admin` | 首次启动预置管理员用户名（配合下项使用） |
| `ADMIN_INIT_PASSWORD` | - | 若设置，则跳过网页初始化流程直接使用该密码 |

---

## 相关文档

- [架构与开发文档 (docs/DEVELOPMENT.md)](./docs/DEVELOPMENT.md)

## License

MIT
