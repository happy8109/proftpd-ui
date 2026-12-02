# ProFTPD UI

轻量级 ProFTPD Web 管理界面，基于 **Node.js (TypeScript) + Vue 3** 构建。  
支持通过 **远程 SSH/SFTP 模式**（方便本地开发测试与远程管理）和 **同机部署模式**（最终部署至 FTP 服务器本地运行）管理 ProFTPD 服务。

## 核心功能

- **管理员认证**：简洁的登录界面、会话管理、登录限流、修改管理员密码。
- **服务器概览与关键配置**：
  - 查看 ProFTPD 服务运行状态，支持安全重载（`reload`）/重启（`restart`）。
  - 表单化管理关键配置（`/etc/proftpd/conf.d/custom.conf`）：端口、被动端口段 `PassivePorts`、`DefaultRoot`、`Umask`、`AllowOverwrite`、`UseEncoding`、`MaxClients` 等。
  - 修改配置前自动备份，并通过 `proftpd -t` 校验语法后再应用。
- **虚拟用户与组管理**：
  - 基于 ProFTPD `mod_auth_file.c` 管理 `ftpd.passwd` 与 `ftpd.group`。
  - 支持用户增删改、密码重置、主目录配置与自动初始化。
- **文件与目录管理**：
  - 目录浏览、新建文件夹/文件、多文件上传/下载、重命名、文本在线编辑、删除、目录树移动。
  - 严格的根目录白名单沙箱校验，防止路径穿越。
- **权限管理**：
  - 面向 FTP 业务的目录访问控制（ProFTPD `<Directory>` / `<Limit>` 规则，如只读、禁止删除、仅上传等）。
  - 轻量级 Linux 文件权限查看与必要归属修复（如自动对齐用户主目录权限）。
- **系统设置**：
  - 运行模式切换（远程 SSH/SFTP 模式 / 本地直连模式）。
  - 目标服务器连接信息、ProFTPD 配置文件路径、允许管理的根目录白名单配置。
  - 审计日志查看。

## 技术栈

| 层级 | 技术选型 | 说明 |
| :--- | :--- | :--- |
| **后端** | Node.js (v18+) + TypeScript + Fastify | 轻量高性能、原生 TypeScript 友好、单进程托管前端静态资源 |
| **前端** | Vue 3 + Vite + TypeScript + Tailwind CSS | 现代响应式 SPA，打包后由后端直接提供静态服务 |
| **存储** | 本地加密 JSON 文件 | 零原生 C++ 编译依赖，完美兼容 Windows 开发机与 Linux ARM64 服务器 |
| **远程驱动** | `ssh2` (SSH + SFTP) | 远程模式下执行命令与流式传输文件 |
| **本地驱动** | Node.js `fs` + `child_process` | 同机部署模式下本地直写磁盘，无二次中转损耗 |

## 架构概览

项目采用 **Driver 适配器模式**，将上层业务逻辑与底层主机操作解耦：

- **阶段一（当前优先）**：实现 `SshDriver`，在开发机运行即可直接连接远程 ProFTPD 服务器进行开发与联调测试。
- **阶段二（最终部署）**：实现 `LocalDriver`，将编译产物直接部署到 ProFTPD 所在服务器，通过 `systemd` 单进程托管运行。

详细的架构设计、API 规划、配置文件解析规范与安全设计请参阅：[开发文档 (docs/DEVELOPMENT.md)](./docs/DEVELOPMENT.md)。

## 规划目录结构

```text
proftpd-ui/
├── docs/                  # 设计与开发文档
│   └── DEVELOPMENT.md
├── server/                # Node.js + Fastify 后端源码
│   ├── src/
│   │   ├── drivers/       # SshDriver / LocalDriver 底层适配器
│   │   ├── services/      # ProFTPD 配置、用户、文件、权限业务逻辑
│   │   ├── routes/        # REST API 路由
│   │   └── utils/         # 加密、哈希、路径沙箱、配置解析器
│   └── package.json
├── web/                   # Vue 3 + Vite 前端源码
│   ├── src/
│   │   ├── views/         # 登录、概览、配置、用户、文件管理、设置
│   │   ├── components/    # 目录树、上传器、编辑器、权限弹窗
│   │   └── api/           # API 客户端封装
│   └── package.json
├── data/                  # 运行时配置与日志（已加入 .gitignore）
├── .gitignore
└── README.md
```

## 快速开始

### 1. 本地开发 / 远程管理模式（推荐先用于联调测试）

需要 Node.js `v18+`。

```bash
# 安装前后端依赖
npm run install:all

# 构建前后端
npm run build

# 启动服务（单进程单端口，默认监听 3001）
npm start
```

打开浏览器访问 `http://127.0.0.1:3001`：
1. 首次进入设置管理员账号密码；
2. 前往 **系统设置**，填写目标 ProFTPD 服务器的 SSH 地址与用户名，点击 **测试连接** 并保存；
3. 即可开始使用 **文件管理**、**用户与权限** 和 **FTP 配置**。

如需开发热重载模式，可分别启动后端与前端：

```bash
npm run dev:server   # 后端监听 3001
npm run dev:web      # 前端 Vite 监听 5173（自动代理 /api）
```

### 2. 同机部署至 FTP 服务器（Debian / ARM64 / systemd）

1. 在目标 FTP 服务器安装 Node.js（v18+，如 `apt install nodejs npm` 或使用 NodeSource）。
2. 将本项目构建后的文件部署到 `/opt/proftpd-ui`（或在服务器执行 `npm run install:all && npm run build`）。
3. 安装并启动 `systemd` 服务：

```bash
sudo cp deploy/proftpd-ui.service /etc/systemd/system/proftpd-ui.service
sudo systemctl daemon-reload
sudo systemctl enable --now proftpd-ui
sudo systemctl status proftpd-ui
```

4. 浏览器访问 `http://<FTP服务器IP>:3001`，在 **系统设置** 中将服务器 IP 填写为 `127.0.0.1` 并保存即可。

## 开发路线图

- [x] 环境调研、架构选型与文档初始化
- [x] M1：工程骨架搭建（Backend + Vue 3 Frontend）、登录鉴权、设置页与 `SshDriver` 连通性测试
- [x] M2：ProFTPD 服务状态监控与关键配置管理（含备份与 `proftpd -t` 校验）
- [x] M3：虚拟用户/组管理（`ftpd.passwd` / `ftpd.group`）与目录访问权限模板（`ui-limits.conf`）
- [x] M4：文件与目录管理（增删改、流式上传下载、在线编辑、目录树一键移动）及权限修复
- [x] M5：`LocalDriver` 本机直连驱动与 Linux `systemd` 同机部署方案

## License

MIT
