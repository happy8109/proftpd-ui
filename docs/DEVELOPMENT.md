# ProFTPD UI 开发与架构文档

本文档描述 ProFTPD UI 的架构设计、核心模块实现、REST API 规范与安全基线，并与当前交付代码保持同步。

---

## 1. 产品定位与目标环境

### 1.1 设计原则

- **场景聚焦**：解决 Windows 资源管理器访问 FTP 时无法移动目录的痛点，并提供文件与 ACL 权限、虚拟用户、核心配置、IP 黑白名单、操作日志等轻量化 Web 管理能力。
- **极简交互**：高频配置中文直白展示，底层参数（`Umask`、`RequireValidShell`、原始配置文本、传统 `chmod`）默认折叠，不干扰日常操作。
- **统一连接模型**：无论是远程管理开发/测试机，还是与 ProFTPD 同机部署（连接 `127.0.0.1`），均统一通过 `SshDriver`（SSH + SFTP）访问主机，保持代码路径单一、稳定。

### 1.2 参考运行环境

- **操作系统**：Debian 13 (trixie) / 常见 Linux 发行版（x86_64 & ARM64）
- **FTP 服务**：ProFTPD `1.3.x`（`systemd` 托管，`mod_auth_file.c` 虚拟用户认证）
- **相关文件默认路径**（可在设置页自定义）：
  - 自定义配置：`/etc/proftpd/conf.d/custom.conf`
  - 目录访问策略：`/etc/proftpd/conf.d/ui-limits.conf`
  - IP 黑白名单：`/etc/proftpd/conf.d/ui-ip-acl.conf`
  - 虚拟用户文件：`/etc/proftpd/ftpd.passwd`
  - 虚拟用户组文件：`/etc/proftpd/ftpd.group`

---

## 2. 总体架构

### 2.1 后端（`server/`）

基于 **Fastify + TypeScript**，核心分层如下：

- **驱动层（`server/src/drivers/`）**：
  - `types.ts` 定义统一的 `HostDriver` 接口（命令执行 `exec`、文本读写 `readTextFile`/`writeTextFile`、目录列举 `listDir`、状态 `stat`、`mkdir`/`remove`/`move`/`chmod`/`chown` 及流式读写 `createReadStream`/`createWriteStream`）。
  - `ssh-driver.ts` 基于 `ssh2` 实现全部操作：支持 SSH 密钥（默认自动探测 `~/.ssh/id_ed25519` 或 `id_rsa`）或密码认证；支持 `sudo -n` 免密提权或加密存储的 `sudo -S` 密码提权；`remove()` 与 `move()` 在普通权限被拒时自动回退 `sudo` 重试。
- **服务层（`server/src/services/`）**：
  - `store.ts`：管理 `data/auth.json`、`data/settings.json`、`data/audit.log.jsonl`。管理员密码使用 `crypto.scrypt` 加盐哈希；SSH 密码、私钥、口令及 sudo 密码使用 `AES-256-GCM` 加密持久化，文件权限 `600`。
  - `proftpd-config.ts`：结构化解析与增量回写 `custom.conf`，保留未知指令与注释，支持 `<IfModule mod_lang.c>` 块管理。
  - `proftpd-users.ts`：解析与序列化 `ftpd.passwd` / `ftpd.group`，支持 `!` 前缀锁定停用账号。
  - `proftpd-limits.ts`：将「完全控制 / 仅上传（不可删）/ 只读」模板编译为 `<Directory>` + `<Limit>` 配置并保留元数据以便无损回显。
  - `proftpd-ip-acl.ts`：校验 IPv4/IPv6 与 CIDR 网段，将图形化黑白名单规则（含单条 `enabled` 停用/启用标记）编译为 `<Limit LOGIN>` 配置。
  - `acl.ts`：解析 `getfacl -p` 输出并映射 `rw / ro / none` 权限级别，关联 `ftpd.passwd` 虚拟用户与系统用户。
- **路由层（`server/src/routes/`）**：`auth.ts`、`files.ts`、`proftpd.ts`、`users.ts`、`settings.ts`。
- **生产托管（`server/src/index.ts`）**：当 `web/dist` 存在时由 `@fastify/static` 直接托管前端静态资源，并回退 `index.html` 支持 SPA 前端路由。

### 2.2 前端（`web/`）

基于 **Vue 3 + Vite + TypeScript + Tailwind CSS + Lucide Icons**：

- `layouts/AppLayout.vue`：居中一体化外壳（`max-w-7xl`），左侧 6 个一级菜单：**文件管理**、**用户与权限**、**FTP 配置**、**黑白名单**、**操作日志**、**系统设置**。
- `views/FilesView.vue` + `components/FolderTreeNode.vue` + `components/PermissionsModal.vue`：一体化双栏文件管理器（左侧常驻目录树、右侧路径栏与文件表、等高内联批量操作栏、右上角悬浮提示、目录树移动弹窗、在线文本编辑器、ACL + `chmod` 统一权限弹窗）。
- `components/ProftpdSetupWizardModal.vue`：三步式 ProFTPD 一键安装与初始化向导（环境体检与 `apt-get` 安装、无互联网局域网优化分支、FTP 根目录 ACL 与初始客户端账号初始化），支持未安装时自动弹出及系统设置手动打开。
- `views/UsersView.vue`：虚拟用户列表与目录访问策略标签页。
- `views/ConfigView.vue`：ProFTPD 状态控制、核心配置表单与一键局域网优化预设。
- `views/IpAclView.vue`：图形化 IP 黑白名单表格（支持单条停用/启用、增删改、防误锁校验）。
- `views/AuditLogsView.vue`：审计日志分页（15 条/页）、来源 IP 列、刷新与清空。
- `views/SettingsView.vue`：SSH 连接设置、连通性测试、根目录白名单、高级路径/默认 UID/GID 配置与管理员改密。

---

## 3. REST API 概览

除 `/api/health`、`/api/auth/status`、`/api/auth/setup`、`/api/auth/login` 外，所有 `/api/*` 接口均受 JWT Cookie 鉴权保护。

| 模块 | 方法与路径 | 说明 |
| :--- | :--- | :--- |
| **认证** | `GET /api/auth/status` | 检查是否已初始化及当前登录态 |
| | `POST /api/auth/setup` | 首次初始化管理员账号 |
| | `POST /api/auth/login` | 登录（15 分钟内单 IP 限流 10 次） |
| | `POST /api/auth/logout` | 退出登录并清除 Cookie |
| | `PUT /api/auth/password` | 修改管理员密码 |
| **文件与 ACL** | `GET /api/files/roots` | 获取配置状态与允许管理的根目录列表 |
| | `GET /api/files/list?path=...` | 列举目录内容（目录优先、中文排序） |
| | `GET /api/files/dirs?path=...` | 仅返回子目录（供目录树懒加载） |
| | `GET /api/files/content?path=...` | 读取小文本文件内容（≤ 2MB） |
| | `PUT /api/files/content` | 保存文本文件内容 |
| | `POST /api/files/mkdir` | 新建目录（自动对齐父目录 ACL/属主） |
| | `POST /api/files/touch` | 新建空白文件（自动对齐父目录 ACL/属主） |
| | `POST /api/files/upload?dir=...` | 流式多文件上传（自动对齐 ACL/属主） |
| | `GET /api/files/download?path=...` | 流式下载文件 |
| | `POST /api/files/move` | 重命名或批量移动文件/目录（禁止移入自身子目录） |
| | `DELETE /api/files` | 批量删除文件或目录（禁止删除根目录） |
| | `POST /api/files/chmod` | 修改八进制 POSIX 权限（支持递归） |
| | `GET /api/files/acl?path=...` | 读取文件/目录 Linux ACL 权限并关联 FTP 账号 |
| | `PUT /api/files/acl` | 更新 Linux ACL 权限及目录 `default:` 继承规则 |
| **服务与配置** | `GET /api/proftpd/status` | 检查服务器连通性、ProFTPD 版本、运行状态与 sudo 状态 |
| | `POST /api/proftpd/action` | 执行 `test` / `reload` / `restart` |
| | `GET /api/proftpd/config` | 读取 `custom.conf` 原始内容与结构化配置 |
| | `PUT /api/proftpd/config` | 备份、校验并重载 `custom.conf`（失败自动回滚） |
| | `GET /api/proftpd/ip-acl` | 读取 `ui-ip-acl.conf` 黑白名单配置 |
| | `PUT /api/proftpd/ip-acl` | 校验、备份并重载 `ui-ip-acl.conf` |
| | `GET /api/proftpd/env-check` | 检测 OS、ProFTPD、`apt-get`、`acl`、`openssl` 与 `sudo` 状态 |
| | `POST /api/proftpd/install` | 通过 `apt-get` 一键安装 `proftpd-core`、`acl` 与 `openssl` |
| | `POST /api/proftpd/setup-wizard` | 执行标准化初始化配置（含局域网分支）、建目录与 ACL 继承并启动服务 |
| **用户与目录策略** | `GET /api/users` | 获取虚拟用户列表与组列表 |
| | `POST /api/users` | 新增虚拟用户（通过 `openssl passwd -6` 生成哈希，可选自动建主目录） |
| | `PUT /api/users/:username` | 更新用户密码、主目录、备注、UID/GID 或停用状态 |
| | `DELETE /api/users/:username` | 删除虚拟用户（保留磁盘文件） |
| | `GET /api/limits` | 读取 `ui-limits.conf` 目录访问规则 |
| | `PUT /api/limits` | 校验、备份并重载 `ui-limits.conf` |
| **设置与日志** | `GET /api/settings` | 获取系统设置（敏感凭据脱敏返回） |
| | `PUT /api/settings` | 更新系统设置并加密持久化 |
| | `POST /api/settings/test-connection` | 测试目标服务器 SSH 连通性与服务状态 |
| | `GET /api/audit-logs?page=1&pageSize=15` | 分页获取操作审计日志 |
| | `DELETE /api/audit-logs` | 清空全部操作审计日志 |

---

## 4. 安全机制

1. **路径沙箱（`utils/shell.ts`）**：所有文件与目录接口均调用 `normalizeAndValidatePath()`，对路径执行 POSIX 规范化后严格比对 `allowedRoots` 白名单前缀，拦截 `../` 越权、空字节注入与未授权目录访问，并禁止重命名、移动或删除根目录本身。
2. **命令注入防护**：所有拼接到远程 Shell 的路径、用户名、权限模式均经 `shellEscape()` 单引号安全转义与正则白名单校验；密码哈希通过 Base64 + `stdin` 管道传入 `openssl passwd -6 -stdin`，不暴露于命令行参数或进程列表中。
3. **配置变更闭环**：对 `custom.conf`、`ui-limits.conf`、`ui-ip-acl.conf` 的每次修改均执行 **自动备份 -> 写入 -> `proftpd -t` 校验 -> 失败自动回滚 / 成功 `systemctl reload proftpd`**。
4. **凭据加密**：`data/auth.json` 与 `data/settings.json` 以 `600` 权限保存，敏感字段采用 `AES-256-GCM` 加密且永不返回明文到前端。
