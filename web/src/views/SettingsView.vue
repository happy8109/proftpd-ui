<script setup lang="ts">
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Plug,
  Save,
  Shield,
  XCircle,
} from 'lucide-vue-next';
import { onMounted, reactive, ref } from 'vue';
import { api, type AuditLogEntry, type ConnectionTestResult, type PublicAppSettings } from '../api/client';

const loading = ref(true);
const saving = ref(false);
const testing = ref(false);
const showAdvanced = ref(false);
const saveMessage = ref('');
const saveError = ref('');
const testResult = ref<ConnectionTestResult | null>(null);
const auditLogs = ref<AuditLogEntry[]>([]);

const pwdForm = reactive({ oldPassword: '', newPassword: '', confirmPassword: '' });
const pwdMsg = ref('');
const pwdErr = ref('');
const changingPwd = ref(false);

const form = reactive({
  mode: 'ssh' as 'ssh' | 'local',
  ssh: {
    host: '',
    port: 22,
    username: '',
    authType: 'key' as 'key' | 'password',
    privateKeyPath: '',
    password: '',
    sudoPassword: '',
    hasPassword: false,
    hasSudoPassword: false,
  },
  allowedRootsText: '/srv/ftp',
  paths: {
    customConf: '/etc/proftpd/conf.d/custom.conf',
    limitsConf: '/etc/proftpd/conf.d/ui-limits.conf',
    passwdFile: '/etc/proftpd/ftpd.passwd',
    groupFile: '/etc/proftpd/ftpd.group',
    proftpdBin: '/usr/sbin/proftpd',
  },
  defaultUid: 1000,
  defaultGid: 1000,
});

function applySettings(data: PublicAppSettings) {
  form.mode = data.mode;
  form.ssh.host = data.ssh.host;
  form.ssh.port = data.ssh.port;
  form.ssh.username = data.ssh.username;
  form.ssh.authType = data.ssh.authType;
  form.ssh.privateKeyPath = data.ssh.privateKeyPath;
  form.ssh.hasPassword = data.ssh.hasPassword;
  form.ssh.hasSudoPassword = data.ssh.hasSudoPassword;
  form.ssh.password = '';
  form.ssh.sudoPassword = '';
  form.allowedRootsText = data.allowedRoots.join('\n');
  form.paths = { ...data.paths };
  form.defaultUid = data.defaultUid;
  form.defaultGid = data.defaultGid;
}

async function loadAll() {
  loading.value = true;
  try {
    const [settings, logRes] = await Promise.all([api.getSettings(), api.getAuditLogs(20)]);
    applySettings(settings);
    auditLogs.value = logRes.logs;
  } finally {
    loading.value = false;
  }
}

onMounted(loadAll);

function buildPayload() {
  const allowedRoots = form.allowedRootsText
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

  return {
    mode: form.mode,
    ssh: {
      host: form.ssh.host,
      port: Number(form.ssh.port) || 22,
      username: form.ssh.username,
      authType: form.ssh.authType,
      privateKeyPath: form.ssh.privateKeyPath,
      ...(form.ssh.password ? { password: form.ssh.password } : {}),
      ...(form.ssh.sudoPassword ? { sudoPassword: form.ssh.sudoPassword } : {}),
    },
    allowedRoots,
    paths: { ...form.paths },
    defaultUid: Number(form.defaultUid) || 1000,
    defaultGid: Number(form.defaultGid) || 1000,
  };
}

async function handleSave() {
  saving.value = true;
  saveMessage.value = '';
  saveError.value = '';
  try {
    const updated = await api.saveSettings(buildPayload());
    applySettings(updated);
    saveMessage.value = '设置已保存';
    const logRes = await api.getAuditLogs(20);
    auditLogs.value = logRes.logs;
  } catch (err) {
    saveError.value = err instanceof Error ? err.message : '保存失败';
  } finally {
    saving.value = false;
  }
}

async function handleTest() {
  testing.value = true;
  testResult.value = null;
  try {
    testResult.value = await api.testConnection(buildPayload());
    const logRes = await api.getAuditLogs(20);
    auditLogs.value = logRes.logs;
  } catch (err) {
    testResult.value = {
      ok: false,
      message: err instanceof Error ? err.message : '测试失败',
    };
  } finally {
    testing.value = false;
  }
}

async function handleChangePassword() {
  pwdMsg.value = '';
  pwdErr.value = '';
  if (pwdForm.newPassword !== pwdForm.confirmPassword) {
    pwdErr.value = '两次输入的新密码不一致';
    return;
  }
  changingPwd.value = true;
  try {
    await api.changePassword(pwdForm.oldPassword, pwdForm.newPassword);
    pwdForm.oldPassword = '';
    pwdForm.newPassword = '';
    pwdForm.confirmPassword = '';
    pwdMsg.value = '管理员密码已更新';
  } catch (err) {
    pwdErr.value = err instanceof Error ? err.message : '修改密码失败';
  } finally {
    changingPwd.value = false;
  }
}

function formatTime(iso: string) {
  return new Date(iso).toLocaleString('zh-CN', { hour12: false });
}
</script>

<template>
  <div v-if="loading" class="text-sm text-slate-400 py-8 text-center">正在加载设置...</div>

  <div v-else class="space-y-6">
    <!-- Server Connection Card -->
    <section class="bg-white rounded-xl border border-slate-200 p-6">
      <div class="flex items-center justify-between mb-5">
        <div>
          <h2 class="text-base font-semibold text-slate-800">FTP 服务器连接</h2>
          <p class="text-xs text-slate-500 mt-0.5">
            支持“远程 SSH 管理”或直接部署到 FTP 服务器上的“本机直连”模式。
          </p>
        </div>
        <div class="flex items-center gap-2">
          <button
            type="button"
            :disabled="testing"
            class="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 rounded-lg transition-colors"
            @click="handleTest"
          >
            <Plug class="w-4 h-4" />
            <span>{{ testing ? '测试中...' : '测试连接' }}</span>
          </button>
          <button
            type="button"
            :disabled="saving"
            class="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-lg transition-colors"
            @click="handleSave"
          >
            <Save class="w-4 h-4" />
            <span>{{ saving ? '保存中...' : '保存设置' }}</span>
          </button>
        </div>
      </div>

      <!-- Run Mode Selector -->
      <div class="mb-4 flex items-center gap-3">
        <span class="text-sm font-medium text-slate-700">运行模式：</span>
        <div class="inline-flex bg-slate-100 p-1 rounded-lg">
          <button
            type="button"
            class="px-3 py-1 text-xs font-medium rounded-md transition-colors"
            :class="form.mode === 'ssh' ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-500 hover:text-slate-800'"
            @click="form.mode = 'ssh'"
          >
            远程 SSH 模式
          </button>
          <button
            type="button"
            class="px-3 py-1 text-xs font-medium rounded-md transition-colors"
            :class="form.mode === 'local' ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-500 hover:text-slate-800'"
            @click="form.mode = 'local'"
          >
            本机同机部署模式
          </button>
        </div>
      </div>

      <div v-if="form.mode === 'ssh'" class="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div>
          <label class="block text-sm font-medium text-slate-700 mb-1">服务器 IP / 主机名</label>
          <input
            v-model="form.ssh.host"
            type="text"
            placeholder="例如 192.168.9.138"
            class="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>
        <div>
          <label class="block text-sm font-medium text-slate-700 mb-1">SSH 端口</label>
          <input
            v-model.number="form.ssh.port"
            type="number"
            class="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>
        <div>
          <label class="block text-sm font-medium text-slate-700 mb-1">SSH 用户名</label>
          <input
            v-model="form.ssh.username"
            type="text"
            placeholder="例如 happy8109"
            class="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>
      </div>

      <div v-if="form.mode === 'ssh'" class="grid grid-cols-1 md:grid-cols-2 gap-4 mt-4">
        <div>
          <label class="block text-sm font-medium text-slate-700 mb-1">认证方式</label>
          <select
            v-model="form.ssh.authType"
            class="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
          >
            <option value="key">SSH 密钥（默认自动读取本机 ~/.ssh）</option>
            <option value="password">密码认证</option>
          </select>
        </div>

        <div v-if="form.ssh.authType === 'key'">
          <label class="block text-sm font-medium text-slate-700 mb-1">私钥路径（留空自动查找）</label>
          <input
            v-model="form.ssh.privateKeyPath"
            type="text"
            placeholder="默认 ~/.ssh/id_ed25519 或 id_rsa"
            class="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>

        <div v-else>
          <label class="block text-sm font-medium text-slate-700 mb-1">
            SSH 密码
            <span v-if="form.ssh.hasPassword" class="text-xs text-emerald-600 font-normal">（已保存，留空不修改）</span>
          </label>
          <input
            v-model="form.ssh.password"
            type="password"
            placeholder="输入 SSH 登录密码"
            class="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>
      </div>

      <div class="mt-4">
        <label class="block text-sm font-medium text-slate-700 mb-1">
          允许管理的 FTP 根目录（每行一个路径，用于安全限制文件管理范围）
        </label>
        <textarea
          v-model="form.allowedRootsText"
          rows="2"
          class="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
          placeholder="/srv/ftp"
        />
      </div>

      <!-- Test Result Banner -->
      <div
        v-if="testResult"
        class="mt-4 rounded-lg px-4 py-3 text-sm border flex items-start gap-2.5"
        :class="
          testResult.ok
            ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
            : 'bg-red-50 border-red-200 text-red-700'
        "
      >
        <CheckCircle2 v-if="testResult.ok" class="w-5 h-5 shrink-0 mt-0.5 text-emerald-600" />
        <XCircle v-else class="w-5 h-5 shrink-0 mt-0.5 text-red-500" />
        <div class="space-y-1">
          <div class="font-medium">{{ testResult.message }}</div>
          <div v-if="testResult.ok" class="text-xs text-emerald-700 flex flex-wrap gap-x-4 gap-y-1">
            <span>主机：{{ testResult.hostname }}</span>
            <span>版本：{{ testResult.proftpdVersion }}</span>
            <span>服务状态：{{ testResult.proftpdStatus }}</span>
            <span>sudo 权限：{{ testResult.sudoOk ? '已就绪' : '需要配置' }}</span>
          </div>
        </div>
      </div>

      <div v-if="saveMessage" class="mt-3 text-sm text-emerald-600">{{ saveMessage }}</div>
      <div v-if="saveError" class="mt-3 text-sm text-red-600">{{ saveError }}</div>

      <!-- Collapsible Advanced Settings -->
      <div class="mt-5 pt-4 border-t border-slate-100">
        <button
          type="button"
          class="inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-800"
          @click="showAdvanced = !showAdvanced"
        >
          <ChevronDown v-if="showAdvanced" class="w-4 h-4" />
          <ChevronRight v-else class="w-4 h-4" />
          <span>高级设置（ProFTPD 路径、默认 UID/GID、sudo 密码）</span>
        </button>

        <div v-if="showAdvanced" class="mt-4 space-y-4 bg-slate-50 p-4 rounded-lg border border-slate-200">
          <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label class="block text-xs font-medium text-slate-600 mb-1">自定义配置文件 (custom.conf)</label>
              <input
                v-model="form.paths.customConf"
                type="text"
                class="w-full px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-lg bg-white"
              />
            </div>
            <div>
              <label class="block text-xs font-medium text-slate-600 mb-1">目录权限配置文件 (ui-limits.conf)</label>
              <input
                v-model="form.paths.limitsConf"
                type="text"
                class="w-full px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-lg bg-white"
              />
            </div>
            <div>
              <label class="block text-xs font-medium text-slate-600 mb-1">虚拟用户文件 (ftpd.passwd)</label>
              <input
                v-model="form.paths.passwdFile"
                type="text"
                class="w-full px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-lg bg-white"
              />
            </div>
            <div>
              <label class="block text-xs font-medium text-slate-600 mb-1">虚拟用户组文件 (ftpd.group)</label>
              <input
                v-model="form.paths.groupFile"
                type="text"
                class="w-full px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-lg bg-white"
              />
            </div>
          </div>

          <div class="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label class="block text-xs font-medium text-slate-600 mb-1">默认映射 UID</label>
              <input
                v-model.number="form.defaultUid"
                type="number"
                class="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
              />
            </div>
            <div>
              <label class="block text-xs font-medium text-slate-600 mb-1">默认映射 GID</label>
              <input
                v-model.number="form.defaultGid"
                type="number"
                class="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
              />
            </div>
            <div>
              <label class="block text-xs font-medium text-slate-600 mb-1">
                sudo 密码（可选，加密存储）
                <span v-if="form.ssh.hasSudoPassword" class="text-emerald-600">已保存</span>
              </label>
              <input
                v-model="form.ssh.sudoPassword"
                type="password"
                placeholder="若已配免密 sudo 可留空"
                class="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
              />
            </div>
          </div>
        </div>
      </div>
    </section>

    <!-- Admin Password Card -->
    <section class="bg-white rounded-xl border border-slate-200 p-6">
      <div class="flex items-center gap-2 mb-4">
        <Shield class="w-4 h-4 text-slate-500" />
        <h2 class="text-base font-semibold text-slate-800">修改面板登录密码</h2>
      </div>
      <form class="grid grid-cols-1 md:grid-cols-4 gap-3 items-end" @submit.prevent="handleChangePassword">
        <div>
          <label class="block text-xs font-medium text-slate-600 mb-1">当前密码</label>
          <input
            v-model="pwdForm.oldPassword"
            type="password"
            required
            class="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
          />
        </div>
        <div>
          <label class="block text-xs font-medium text-slate-600 mb-1">新密码（至少 6 位）</label>
          <input
            v-model="pwdForm.newPassword"
            type="password"
            required
            minlength="6"
            class="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
          />
        </div>
        <div>
          <label class="block text-xs font-medium text-slate-600 mb-1">确认新密码</label>
          <input
            v-model="pwdForm.confirmPassword"
            type="password"
            required
            minlength="6"
            class="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
          />
        </div>
        <button
          type="submit"
          :disabled="changingPwd"
          class="py-2 px-4 text-sm font-medium text-white bg-slate-800 hover:bg-slate-900 disabled:opacity-50 rounded-lg transition-colors"
        >
          {{ changingPwd ? '更新中...' : '更新密码' }}
        </button>
      </form>
      <div v-if="pwdMsg" class="mt-2 text-sm text-emerald-600">{{ pwdMsg }}</div>
      <div v-if="pwdErr" class="mt-2 text-sm text-red-600">{{ pwdErr }}</div>
    </section>

    <!-- Audit Logs Card -->
    <section class="bg-white rounded-xl border border-slate-200 p-6">
      <h2 class="text-base font-semibold text-slate-800 mb-3">近期操作日志</h2>
      <div v-if="auditLogs.length === 0" class="text-sm text-slate-400">暂无日志记录</div>
      <div v-else class="overflow-x-auto">
        <table class="w-full text-sm">
          <thead>
            <tr class="text-left text-xs text-slate-500 border-b border-slate-200">
              <th class="py-2 pr-4 font-medium">时间</th>
              <th class="py-2 pr-4 font-medium">操作人</th>
              <th class="py-2 pr-4 font-medium">动作</th>
              <th class="py-2 pr-4 font-medium">详情</th>
              <th class="py-2 font-medium">结果</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-100">
            <tr v-for="(log, idx) in auditLogs" :key="idx">
              <td class="py-2 pr-4 text-xs text-slate-500 whitespace-nowrap">{{ formatTime(log.timestamp) }}</td>
              <td class="py-2 pr-4 text-slate-700">{{ log.actor }}</td>
              <td class="py-2 pr-4 font-mono text-xs text-slate-600">{{ log.action }}</td>
              <td class="py-2 pr-4 text-slate-700">{{ log.detail }}</td>
              <td class="py-2">
                <span
                  class="inline-block px-2 py-0.5 text-xs rounded-full"
                  :class="log.ok ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700'"
                >
                  {{ log.ok ? '成功' : '失败' }}
                </span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  </div>
</template>
