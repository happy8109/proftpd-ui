# ProFTPD UI 开发文档

本文档记录 ProFTPD 轻量化 Web 管理界面的架构设计、模块规范、接口规划与安全基线，作为后续开发的统一依据。

---

## 1. 产品定位与目标环境基线

### 1.1 产品定位与设计原则

- **核心场景**：目标用户日常主要通过 **Windows 资源管理器** 访问 FTP，本项目重点补齐 Windows 资源管理器**无法移动目录**等痛点，并提供简洁通用的 ProFTPD 管理能力。
- **核心定位**：**文件管理**（高频核心）+ **用户与权限管理** + **FTP 关键配置**。
- **极简界面原则**：
  - 拒绝堆砌生涩的服务器参数，界面只保留高频、直观的中文配置项并附简短说明。
  - 底层参数（如 UID/GID、原始配置文件文本、Linux 权限微调）默认折叠在“高级选项”中，或由系统按合理默认值自动处理。

### 1.2 目标环境基线

基于测试服务器（`192.168.9.138`）实测环境：

- **操作系统**：Debian 13 (trixie)，ARM64 (`aarch64`)
- **FTP 服务**：ProFTPD `1.3.8c`（`systemd` 托管）
- **配置结构**：
  - 主配置：`/etc/proftpd/proftpd.conf`
  - 自定义配置：`/etc/proftpd/conf.d/custom.conf`（已针对 Windows 客户端优化：`UseEncoding utf-8 gbk`、`DefaultRoot ~`、`PassivePorts 39000 40000`、`Umask 002 002` 等）
  - 虚拟用户文件：`/etc/proftpd/ftpd.passwd`（`mod_auth_file.c`）
  - 虚拟用户组文件：`/etc/proftpd/ftpd.group`
  - 目录权限扩展配置（本项目管理）：`/etc/proftpd/conf.d/ui-limits.conf`

---

## 2. 总体架构设计

### 2.1 双模式适配器架构（HostDriver）

为兼顾**开发测试期远程管理**与**生产期同机部署**，后端不直接散落调用 `fs` 或 `ssh2`，而是统一抽象 `HostDriver` 接口：

```ts
export interface HostDriver {
  // 连接与健康检查
  testConnection(): Promise<{ ok: boolean; message: string; version?: string }>;

  // 命令执行（支持按需 sudo，用于 proftpd -t / systemctl reload 等）
  exec(command: string, options?: { sudo?: boolean }): Promise<{ code: number; stdout: string; stderr: string }>;

  // 文本配置读写（支持原子写入与备份）
  readTextFile(filePath: string, options?: { sudo?: boolean }): Promise<string>;
  writeTextFile(filePath: string, content: string, options?: { sudo?: boolean; mode?: string }): Promise<void>;

  // 文件系统操作（严格受限于根目录白名单）
  listDir(dirPath: string): Promise<FileEntry[]>;
  stat(targetPath: string): Promise<FileEntry>;
  mkdir(dirPath: string): Promise<void>;
  remove(targetPath: string, recursive?: boolean): Promise<void>;
  move(srcPath: string, destPath: string): Promise<void>;
  chmod(targetPath: string, mode: string, recursive?: boolean): Promise<void>;
  chown(targetPath: string, uid: number, gid: number, recursive?: boolean): Promise<void>;

  // 流式传输（支持大文件）
  createReadStream(filePath: string): Promise<NodeJS.ReadableStream>;
  createWriteStream(filePath: string): Promise<NodeJS.WritableStream>;
}
```

- **`SshDriver`（M1 优先实现）**：基于 `ssh2` 实现，通过 SSH 执行受控命令、通过 SFTP 进行文件浏览与流式传输。
- **`LocalDriver`（M5 实现）**：基于 Node.js 原生 `fs` + `child_process` 实现，部署在 FTP 本机时零网络中转开销。

### 2.2 部署形态

- **开发环境**：
  - 后端：`server/` 运行在本地 Node.js（默认端口 `3001`）
  - 前端：`web/` 运行 Vite Dev Server（默认端口 `5173`，代理 `/api` 至 `3001`）
- **生产环境（同机部署）**：
  - 前端执行 `npm run build` 生成 `web/dist/`
  - 后端静态托管 `web/dist/`，单进程单端口运行，通过 `systemd` 守护。

---

## 3. 数据存储设计

为保证极简轻量与跨平台（Windows 开发机 -> Linux ARM64 生产机，无原生 C++ 编译依赖），面板自身数据全部存于 `data/` 目录下的 JSON 文件中：

| 文件 | 用途 | 安全要求 |
| :--- | :--- | :--- |
| `data/auth.json` | 管理员用户名、加盐 `scrypt` 密码哈希、JWT 密钥 | 文件权限 `600` |
| `data/settings.json` | 运行模式（`ssh` / `local`）、SSH 连接信息（敏感字段 AES-256-GCM 加密）、ProFTPD 文件路径、允许浏览的根目录白名单 | 文件权限 `600` |
| `data/audit.log.jsonl` | 按行记录关键操作（登录、改配置、增删用户、删移文件） | 定时截断/保留最近 N 条 |

---

## 4. 核心模块设计

### 4.1 管理员认证（Auth）

- 登录接口校验用户名/密码，签发短期 JWT，通过 `HttpOnly`、`SameSite=Strict` Cookie 下发。
- 首次启动若无 `data/auth.json`，引导初始化管理员密码（或通过环境变量 `ADMIN_INIT_PASSWORD` 初始化）。
- 内置登录接口 IP 限流（例如 15 分钟内最多 10 次失败尝试）。

### 4.2 ProFTPD 关键配置管理（Config）

管理对象：`/etc/proftpd/conf.d/custom.conf`。界面保持简洁，仅呈现最常用、可理解的核心项（附中文说明）：

- **常用设置（默认展示）**：
  - **被动模式端口段**（`PassivePorts`，如 `39000 - 40000`）
  - **锁定用户主目录**（`DefaultRoot ~` 开关）
  - **允许覆盖同名文件**（`AllowOverwrite` 开关）
  - **Windows 中文编码兼容**（`UseEncoding utf-8 gbk` 开关/选择）
  - **禁用 IPv6**（`UseIPv6` 开关）
  - **最大连接数**（`MaxClients`，可选）
- **高级设置（默认折叠）**：`Umask`、`RequireValidShell` 以及“查看/编辑原始 `custom.conf` 文本”。
- **保留未知指令**：解析器保留文件中未纳入表单的注释与自定义指令，不暴力覆盖手写配置。
- **安全生效流程**：
  1. 备份当前配置为 `custom.conf.bak.<timestamp>`
  2. 写入新配置
  3. 执行 `/usr/sbin/proftpd -t` 校验语法
  4. 校验失败则自动回滚备份并返回错误详情；校验成功则执行 `systemctl reload proftpd`

### 4.3 虚拟用户与组管理（Users & Groups）

管理对象：`/etc/proftpd/ftpd.passwd` 与 `/etc/proftpd/ftpd.group`。

- **`ftpd.passwd` 格式（类 Unix passwd 7 段式）**：
  `username:password_hash:uid:gid:gecos:homedir:shell`
- **极简表单**：默认只需填写**用户名、密码、主目录（支持目录树选择）、备注**；UID/GID 自动采用默认映射值（可在“高级选项”中按需修改）。
- **密码生成**：使用兼容 Linux `crypt(3)` 的 SHA-512 (`$6$...`) 格式（优先调用纯 JS 实现或目标机 `openssl passwd -6`），避免强依赖 Perl 的 `ftpasswd`。
- **用户创建联动**：
  - 支持勾选“自动创建主目录”，创建后由系统自动对齐目录属主与可写权限，用户无需手动关心 Linux 底层权限。
- **用户禁用**：支持在不删除记录的前提下停用/启用账号。

### 4.4 文件与目录管理（Files — 高频核心）

- **路径沙箱（强制安全边界）**：
  - 在设置页配置允许管理的根目录列表（如 `/srv/ftp`）。
  - 所有文件 API 均先对目标路径执行规范化（`path.posix.normalize` / `realpath`），严格校验必须位于允许的根目录前缀之下，拒绝任何 `..` 越权或符号链接逃逸。
- **核心交互（重点补齐 Windows 资源管理器短板）**：
  - **目录/文件移动**：支持单选或多选文件/目录，通过清晰的目录树弹窗一键移动到目标文件夹（解决 Windows 资源管理器 FTP 无法移动目录的痛点）。
  - 列表浏览（面包屑导航、搜索过滤、排序、显示名称/大小/修改时间）
  - 新建文件夹 / 新建空白文本文件
  - 多文件流式上传（带进度反馈）、单文件流式下载
  - 重命名、文本文件在线查看与保存（限制大小，如 ≤ 2MB）
  - 删除文件/目录（二次确认）

### 4.5 权限管理策略（Permissions）

遵循**“界面极简直观、业务权限为主、Linux 底层权限自动兜底”**原则：

1. **FTP 目录访问权限（主界面可见，简单明了）**：
   - 通过独立的 `/etc/proftpd/conf.d/ui-limits.conf` 管理 `<Directory ...>` 与 `<Limit ...>` 规则。
   - 使用通俗的预设选项，不暴露晦涩的 FTP 协议指令：
     - **完全控制**（读写、上传、重命名、删除）
     - **仅上传（不可删除）**（可浏览/下载/上传/建目录，禁止删除文件与目录）
     - **只读**（仅可浏览与下载）
   - 可针对具体目录绑定指定虚拟用户或用户组；保存时自动走 `proftpd -t` 校验 + `reload`。
2. **Linux 文件系统权限（后台自动兜底，不干扰主界面）**：
   - 日常新建目录/新建用户主目录时，由后端自动设置合理的默认权限与归属，无需人工干预。
   - 仅在文件/目录的“更多 -> 权限修复”中提供极简入口（如“设为标准可读写 `775/664`”或手动输入八进制值），用于偶发底层权限异常时一键修复。

---

## 5. REST API 规划（草案）

所有业务接口均挂载在 `/api` 下，除 `/api/auth/login` 与 `/api/auth/status` 外均需登录态校验。

| 模块 | 方法与路径 | 说明 |
| :--- | :--- | :--- |
| **认证** | `GET /api/auth/status` | 获取登录态及是否已完成首次初始化 |
| | `POST /api/auth/setup` | 首次初始化管理员账号 |
| | `POST /api/auth/login` | 登录 |
| | `POST /api/auth/logout` | 退出登录 |
| | `PUT /api/auth/password` | 修改管理员密码 |
| **服务与配置** | `GET /api/proftpd/status` | 获取服务运行状态、版本、当前配置摘要 |
| | `POST /api/proftpd/action` | 执行 `reload` / `restart` / `test` |
| | `GET /api/proftpd/config` | 读取结构化配置与原始配置 |
| | `PUT /api/proftpd/config` | 校验并保存配置（自动备份与回滚） |
| **用户与组** | `GET /api/users` | 获取虚拟用户列表与组列表 |
| | `POST /api/users` | 新增虚拟用户 |
| | `PUT /api/users/:username` | 更新用户（主目录、UID/GID、密码、启用状态） |
| | `DELETE /api/users/:username` | 删除虚拟用户 |
| **FTP 权限规则** | `GET /api/limits` | 读取 `ui-limits.conf` 中的目录访问策略 |
| | `PUT /api/limits` | 保存目录访问策略并校验重载 |
| **文件管理** | `GET /api/files/list?path=...` | 列出目录内容 |
| | `GET /api/files/content?path=...` | 读取小文本文件内容 |
| | `PUT /api/files/content` | 保存文本文件内容 |
| | `POST /api/files/mkdir` | 新建目录 |
| | `POST /api/files/upload` | 流式上传文件 |
| | `GET /api/files/download?path=...` | 流式下载文件 |
| | `POST /api/files/move` | 移动或重命名 |
| | `DELETE /api/files` | 删除文件或目录 |
| | `POST /api/files/chmod` | 修改 POSIX 权限（可选） |
| **设置与日志** | `GET /api/settings` | 获取系统设置（敏感字段脱敏） |
| | `PUT /api/settings` | 更新系统设置 |
| | `POST /api/settings/test-connection` | 测试目标服务器连通性 |
| | `GET /api/audit-logs` | 分页获取操作审计日志 |

---

## 6. 安全基线

1. **严禁命令注入**：构造远程或本地 Shell 命令时，所有路径与参数必须经过严格白名单校验与单引号安全转义，优先使用参数数组（`execFile`）或 SFTP 原生协议操作文件。
2. **最小权限原则**：生产同机部署时，建议为面板创建专用低权限系统用户，并通过 `/etc/sudoers.d/proftpd-ui` 仅放行必要的配置校验、服务重载与配置文件读写脚本。
3. **凭据保护**：SSH 私钥/密码、sudo 密码（若临时启用）仅加密存储或仅留存内存，不写入日志，不返回前端明文。
4. **防止误改系统文件**：文件管理器强制限定在白名单目录内，禁止浏览或操作 `/etc`、`/root`、`/var` 等非 FTP 数据目录。

---

## 7. 里程碑规划

- **M1（骨架与连通）**：初始化 `server/`（Fastify + TS）与 `web/`（Vue 3 + Vite + Tailwind），完成登录、设置页、`SshDriver` 连接测试。
- **M2（配置与服务）**：ProFTPD 状态页、`custom.conf` 解析/编辑、备份、`proftpd -t` 校验与 `reload`。
- **M3（用户管理）**：`ftpd.passwd` / `ftpd.group` 增删改查、密码哈希生成、主目录自动创建。
- **M4（文件与权限）**：文件浏览、上传下载、在线编辑、目录树移动、ProFTPD `<Limit>` 目录权限配置、轻量 `chmod` 弹窗。
- **M5（同机部署）**：补全 `LocalDriver`、编写一键部署脚本与 `systemd` 服务模板，在 `192.168.9.138`（Debian 13 ARM64）实机验收。
