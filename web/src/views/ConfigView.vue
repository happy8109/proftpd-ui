<script setup lang="ts">
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FileCode2,
  RefreshCw,
  RotateCw,
  Save,
  Settings,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-vue-next';
import { onMounted, reactive, ref } from 'vue';
import { useRouter } from 'vue-router';
import {
  api,
  type IpAclEntry,
  type IpAclMode,
  type ProftpdStatus,
  type StructuredProftpdConfig,
} from '../api/client';

const router = useRouter();
const loading = ref(true);
const status = ref<ProftpdStatus | null>(null);
const configPath = ref('');
const rawConfig = ref('');
const showAdvanced = ref(false);
const showRawEditor = ref(false);

const saving = ref(false);
const savingIpAcl = ref(false);
const acting = ref(false);
const feedback = ref<{ type: 'ok' | 'err'; text: string } | null>(null);

const ipAclPath = ref('/etc/proftpd/conf.d/ui-ip-acl.conf');
const ipAclMode = ref<IpAclMode>('disabled');
const ipAclText = ref('');

function entriesToText(entries: IpAclEntry[]): string {
  return entries.map((e) => (e.note ? `${e.target} # ${e.note}` : e.target)).join('\n');
}

function textToEntries(text: string): IpAclEntry[] {
  const result: IpAclEntry[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const hashIdx = trimmed.indexOf('#');
    if (hashIdx >= 0) {
      const target = trimmed.slice(0, hashIdx).trim();
      const note = trimmed.slice(hashIdx + 1).trim();
      if (target) result.push({ target, note });
    } else {
      result.push({ target: trimmed, note: '' });
    }
  }
  return result;
}

const form = reactive<StructuredProftpdConfig>({
  disableIPv6: true,
  defaultRootHome: true,
  allowOverwrite: true,
  windowsEncoding: true,
  useEncoding: 'utf-8 gbk',
  passivePortStart: 39000,
  passivePortEnd: 40000,
  maxClients: null,
  umask: '002 002',
  requireValidShell: false,
});

function applyStructured(s: StructuredProftpdConfig) {
  form.disableIPv6 = s.disableIPv6;
  form.defaultRootHome = s.defaultRootHome;
  form.allowOverwrite = s.allowOverwrite;
  form.windowsEncoding = s.windowsEncoding;
  form.useEncoding = s.useEncoding;
  form.passivePortStart = s.passivePortStart;
  form.passivePortEnd = s.passivePortEnd;
  form.maxClients = s.maxClients;
  form.umask = s.umask;
  form.requireValidShell = s.requireValidShell;
}

async function loadData() {
  loading.value = true;
  feedback.value = null;
  try {
    const st = await api.getProftpdStatus();
    status.value = st;
    if (st.configured && st.ok) {
      const [cfg, ipRes] = await Promise.all([api.getProftpdConfig(), api.getIpAcl()]);
      configPath.value = cfg.configPath;
      rawConfig.value = cfg.raw;
      applyStructured(cfg.structured);
      ipAclPath.value = ipRes.ipAclPath;
      ipAclMode.value = ipRes.mode;
      ipAclText.value = entriesToText(ipRes.entries);
    }
  } catch (err) {
    feedback.value = {
      type: 'err',
      text: err instanceof Error ? err.message : '加载配置失败',
    };
  } finally {
    loading.value = false;
  }
}

onMounted(loadData);

async function saveStructured() {
  saving.value = true;
  feedback.value = null;
  try {
    const res = await api.saveProftpdConfig({
      mode: 'structured',
      structured: {
        ...form,
        passivePortStart: form.passivePortStart ? Number(form.passivePortStart) : null,
        passivePortEnd: form.passivePortEnd ? Number(form.passivePortEnd) : null,
        maxClients: form.maxClients ? Number(form.maxClients) : null,
      },
    });
    rawConfig.value = res.raw;
    applyStructured(res.structured);
    feedback.value = { type: 'ok', text: '配置已自动备份、语法校验通过并成功重载生效' };
  } catch (err) {
    feedback.value = { type: 'err', text: err instanceof Error ? err.message : '保存失败' };
  } finally {
    saving.value = false;
  }
}

async function saveRaw() {
  saving.value = true;
  feedback.value = null;
  try {
    const res = await api.saveProftpdConfig({
      mode: 'raw',
      raw: rawConfig.value,
    });
    rawConfig.value = res.raw;
    applyStructured(res.structured);
    feedback.value = { type: 'ok', text: '原始配置已备份、语法校验通过并成功重载生效' };
  } catch (err) {
    feedback.value = { type: 'err', text: err instanceof Error ? err.message : '保存失败' };
  } finally {
    saving.value = false;
  }
}

async function saveIpAcl() {
  savingIpAcl.value = true;
  feedback.value = null;
  try {
    const entries = textToEntries(ipAclText.value);
    const res = await api.saveIpAcl({ mode: ipAclMode.value, entries });
    ipAclMode.value = res.mode;
    ipAclText.value = entriesToText(res.entries);
    feedback.value = { type: 'ok', text: 'IP 访问控制规则已备份、语法校验通过并重载生效' };
  } catch (err) {
    feedback.value = { type: 'err', text: err instanceof Error ? err.message : '保存 IP 规则失败' };
  } finally {
    savingIpAcl.value = false;
  }
}

function appendLocalhost() {
  const current = ipAclText.value.trim();
  if (current.includes('127.0.0.1')) return;
  ipAclText.value = current ? `${current}\n127.0.0.1 # 本机回环` : '127.0.0.1 # 本机回环';
}

async function runAction(action: 'test' | 'reload' | 'restart') {
  if (action === 'restart' && !window.confirm('确认重启 ProFTPD 服务吗？正在传输的连接可能会短暂中断。')) {
    return;
  }
  acting.value = true;
  feedback.value = null;
  try {
    const res = await api.proftpdAction(action);
    const labelMap = { test: '语法校验', reload: '配置重载', restart: '服务重启' };
    feedback.value = {
      type: 'ok',
      text: `${labelMap[action]}成功${res.output ? `：${res.output}` : ''}`,
    };
    status.value = await api.getProftpdStatus();
  } catch (err) {
    feedback.value = { type: 'err', text: err instanceof Error ? err.message : '操作失败' };
  } finally {
    acting.value = false;
  }
}
</script>

<template>
  <div v-if="loading" class="text-sm text-slate-400 py-10 text-center">正在连接服务器读取配置...</div>

  <!-- Not configured prompt -->
  <div
    v-else-if="!status?.configured"
    class="bg-white rounded-xl border border-slate-200 p-10 text-center"
  >
    <p class="text-slate-700 font-medium">尚未配置目标 FTP 服务器</p>
    <p class="text-sm text-slate-500 mt-1">请先前往“系统设置”填写 SSH 连接信息后再管理 ProFTPD 配置。</p>
    <button
      type="button"
      class="mt-4 inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg"
      @click="router.push('/settings')"
    >
      <Settings class="w-4 h-4" />
      <span>前往系统设置</span>
    </button>
  </div>

  <div v-else class="space-y-6">
    <!-- Service Status Bar -->
    <section class="bg-white rounded-xl border border-slate-200 p-5 flex flex-wrap items-center justify-between gap-4">
      <div class="flex items-center gap-3">
        <span
          class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium"
          :class="
            status.proftpdStatus === 'active'
              ? 'bg-emerald-50 text-emerald-700'
              : 'bg-amber-50 text-amber-700'
          "
        >
          <span
            class="w-2 h-2 rounded-full"
            :class="status.proftpdStatus === 'active' ? 'bg-emerald-500' : 'bg-amber-500'"
          />
          {{ status.proftpdStatus === 'active' ? '服务运行中' : status.proftpdStatus || '状态未知' }}
        </span>
        <div class="text-sm text-slate-700">
          <span class="font-medium">{{ status.hostname }}</span>
          <span class="text-slate-400 mx-2">·</span>
          <span class="text-slate-500">{{ status.proftpdVersion }}</span>
        </div>
      </div>

      <div class="flex items-center gap-2">
        <button
          type="button"
          :disabled="acting"
          class="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 rounded-lg"
          @click="runAction('test')"
        >
          <ShieldCheck class="w-3.5 h-3.5" />
          <span>校验配置</span>
        </button>
        <button
          type="button"
          :disabled="acting"
          class="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 rounded-lg"
          @click="runAction('reload')"
        >
          <RefreshCw class="w-3.5 h-3.5" />
          <span>重载配置</span>
        </button>
        <button
          type="button"
          :disabled="acting"
          class="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-amber-700 bg-amber-50 hover:bg-amber-100 disabled:opacity-50 rounded-lg"
          @click="runAction('restart')"
        >
          <RotateCw class="w-3.5 h-3.5" />
          <span>重启服务</span>
        </button>
      </div>
    </section>

    <!-- Sudo Notice -->
    <div
      v-if="status.ok && !status.sudoOk"
      class="bg-amber-50 border border-amber-200 text-amber-800 rounded-xl px-4 py-3 text-sm flex items-start gap-2.5"
    >
      <AlertTriangle class="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
      <div>
        当前 SSH 账号尚未就绪 sudo 权限，可以正常<strong>查看</strong>配置；如需<strong>保存修改或重载服务</strong>，请在“系统设置 -> 高级设置”中填写 sudo 密码，或在服务器配置免密 sudo。
      </div>
    </div>

    <!-- Feedback Banner -->
    <div
      v-if="feedback"
      class="rounded-xl px-4 py-3 text-sm border whitespace-pre-wrap flex items-start gap-2.5"
      :class="
        feedback.type === 'ok'
          ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
          : 'bg-red-50 border-red-200 text-red-700'
      "
    >
      <CheckCircle2 v-if="feedback.type === 'ok'" class="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
      <AlertTriangle v-else class="w-4 h-4 shrink-0 mt-0.5 text-red-500" />
      <span>{{ feedback.text }}</span>
    </div>

    <!-- Common Settings Form -->
    <section v-if="status.ok" class="bg-white rounded-xl border border-slate-200 p-6">
      <div class="flex items-center justify-between mb-6">
        <div>
          <h2 class="text-base font-semibold text-slate-800">常用配置</h2>
          <p class="text-xs text-slate-500 mt-0.5">
            配置文件：<span class="font-mono">{{ configPath }}</span>（保存时自动备份并校验语法）
          </p>
        </div>
        <button
          type="button"
          :disabled="saving"
          class="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-lg transition-colors"
          @click="saveStructured"
        >
          <Save class="w-4 h-4" />
          <span>{{ saving ? '保存并校验中...' : '保存并生效' }}</span>
        </button>
      </div>

      <div class="divide-y divide-slate-100">
        <!-- Passive Ports -->
        <div class="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div class="text-sm font-medium text-slate-800">被动模式端口段 (PassivePorts)</div>
            <div class="text-xs text-slate-500 mt-0.5">Windows 资源管理器等客户端传输文件使用，防火墙需放行该端口段</div>
          </div>
          <div class="flex items-center gap-2">
            <input
              v-model.number="form.passivePortStart"
              type="number"
              placeholder="39000"
              class="w-24 px-2.5 py-1.5 text-sm border border-slate-300 rounded-lg text-center"
            />
            <span class="text-slate-400">–</span>
            <input
              v-model.number="form.passivePortEnd"
              type="number"
              placeholder="40000"
              class="w-24 px-2.5 py-1.5 text-sm border border-slate-300 rounded-lg text-center"
            />
          </div>
        </div>

        <!-- DefaultRoot -->
        <div class="py-4 flex items-center justify-between gap-4">
          <div>
            <div class="text-sm font-medium text-slate-800">锁定用户主目录 (DefaultRoot ~)</div>
            <div class="text-xs text-slate-500 mt-0.5">推荐开启：每个用户只能访问自己的主目录，看不到服务器系统文件</div>
          </div>
          <input v-model="form.defaultRootHome" type="checkbox" class="w-4 h-4 accent-blue-600 cursor-pointer" />
        </div>

        <!-- AllowOverwrite -->
        <div class="py-4 flex items-center justify-between gap-4">
          <div>
            <div class="text-sm font-medium text-slate-800">允许覆盖同名文件 (AllowOverwrite)</div>
            <div class="text-xs text-slate-500 mt-0.5">开启后上传同名文件可直接覆盖旧文件</div>
          </div>
          <input v-model="form.allowOverwrite" type="checkbox" class="w-4 h-4 accent-blue-600 cursor-pointer" />
        </div>

        <!-- Windows Encoding -->
        <div class="py-4 flex items-center justify-between gap-4">
          <div>
            <div class="text-sm font-medium text-slate-800">Windows 中文文件名兼容 (UTF-8 / GBK)</div>
            <div class="text-xs text-slate-500 mt-0.5">解决 Windows 资源管理器访问 FTP 时中文目录和文件名乱码问题</div>
          </div>
          <input v-model="form.windowsEncoding" type="checkbox" class="w-4 h-4 accent-blue-600 cursor-pointer" />
        </div>

        <!-- Disable IPv6 -->
        <div class="py-4 flex items-center justify-between gap-4">
          <div>
            <div class="text-sm font-medium text-slate-800">禁用 IPv6 (UseIPv6 off)</div>
            <div class="text-xs text-slate-500 mt-0.5">内网 IPv4 环境下推荐开启，避免客户端连接缓慢或超时</div>
          </div>
          <input v-model="form.disableIPv6" type="checkbox" class="w-4 h-4 accent-blue-600 cursor-pointer" />
        </div>

        <!-- MaxClients -->
        <div class="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div class="text-sm font-medium text-slate-800">最大并发连接数 (MaxClients)</div>
            <div class="text-xs text-slate-500 mt-0.5">限制同时在线的 FTP 连接数量，留空表示不限制</div>
          </div>
          <input
            v-model.number="form.maxClients"
            type="number"
            min="1"
            placeholder="不限制"
            class="w-32 px-3 py-1.5 text-sm border border-slate-300 rounded-lg"
          />
        </div>
      </div>

      <!-- Collapsible Advanced Section -->
      <div class="mt-4 pt-4 border-t border-slate-100">
        <button
          type="button"
          class="inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-800"
          @click="showAdvanced = !showAdvanced"
        >
          <ChevronDown v-if="showAdvanced" class="w-4 h-4" />
          <ChevronRight v-else class="w-4 h-4" />
          <span>高级设置（Umask、Shell 校验、原始配置文件）</span>
        </button>

        <div v-if="showAdvanced" class="mt-4 space-y-4 bg-slate-50 p-4 rounded-lg border border-slate-200">
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label class="block text-xs font-medium text-slate-600 mb-1">默认文件掩码 (Umask)</label>
              <input
                v-model="form.umask"
                type="text"
                placeholder="002 002"
                class="w-full px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-lg bg-white"
              />
            </div>
            <div class="flex items-center justify-between bg-white px-3 py-2 rounded-lg border border-slate-200">
              <div>
                <div class="text-xs font-medium text-slate-700">校验有效 Shell (RequireValidShell)</div>
                <div class="text-[11px] text-slate-400">虚拟用户模式需保持关闭</div>
              </div>
              <input v-model="form.requireValidShell" type="checkbox" class="w-4 h-4 accent-blue-600" />
            </div>
          </div>

          <div class="pt-2 border-t border-slate-200">
            <button
              type="button"
              class="inline-flex items-center gap-1.5 text-xs font-medium text-blue-600 hover:text-blue-700"
              @click="showRawEditor = !showRawEditor"
            >
              <FileCode2 class="w-3.5 h-3.5" />
              <span>{{ showRawEditor ? '收起原始配置文件' : '查看 / 直接编辑原始 custom.conf' }}</span>
            </button>

            <div v-if="showRawEditor" class="mt-3 space-y-2">
              <textarea
                v-model="rawConfig"
                rows="12"
                spellcheck="false"
                class="w-full p-3 text-xs font-mono bg-slate-900 text-slate-100 rounded-lg border border-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              <div class="flex justify-end">
                <button
                  type="button"
                  :disabled="saving"
                  class="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-slate-800 hover:bg-slate-900 disabled:opacity-50 rounded-lg"
                  @click="saveRaw"
                >
                  <Save class="w-3.5 h-3.5" />
                  <span>保存原始配置并校验</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>

    <!-- IP Whitelist / Blacklist Card -->
    <section v-if="status.ok" class="bg-white rounded-xl border border-slate-200 p-6">
      <div class="flex flex-wrap items-center justify-between gap-3 mb-5">
        <div>
          <div class="flex items-center gap-2">
            <ShieldAlert class="w-4 h-4 text-blue-600" />
            <h2 class="text-base font-semibold text-slate-800">IP 访问控制（黑白名单）</h2>
          </div>
          <p class="text-xs text-slate-500 mt-0.5">
            基于 ProFTPD <span class="font-mono">&lt;Limit LOGIN&gt;</span>，独立写入
            <span class="font-mono">{{ ipAclPath }}</span>
          </p>
        </div>
        <button
          type="button"
          :disabled="savingIpAcl"
          class="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-lg transition-colors"
          @click="saveIpAcl"
        >
          <Save class="w-4 h-4" />
          <span>{{ savingIpAcl ? '校验并保存中...' : '保存 IP 规则' }}</span>
        </button>
      </div>

      <!-- Mode Switch -->
      <div class="flex flex-wrap items-center gap-3 mb-4">
        <span class="text-sm font-medium text-slate-700">控制模式：</span>
        <div class="inline-flex bg-slate-100 p-1 rounded-lg">
          <button
            type="button"
            class="px-3 py-1.5 text-xs font-medium rounded-md transition-colors"
            :class="ipAclMode === 'disabled' ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-500 hover:text-slate-800'"
            @click="ipAclMode = 'disabled'"
          >
            不限制
          </button>
          <button
            type="button"
            class="px-3 py-1.5 text-xs font-medium rounded-md transition-colors"
            :class="ipAclMode === 'whitelist' ? 'bg-white text-emerald-700 shadow-sm' : 'text-slate-500 hover:text-slate-800'"
            @click="ipAclMode = 'whitelist'"
          >
            白名单（仅允许）
          </button>
          <button
            type="button"
            class="px-3 py-1.5 text-xs font-medium rounded-md transition-colors"
            :class="ipAclMode === 'blacklist' ? 'bg-white text-red-700 shadow-sm' : 'text-slate-500 hover:text-slate-800'"
            @click="ipAclMode = 'blacklist'"
          >
            黑名单（禁止登录）
          </button>
        </div>
      </div>

      <div v-if="ipAclMode === 'disabled'" class="text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded-lg px-4 py-3">
        当前未启用 IP 限制，所有网络地址均可正常登录 FTP。
      </div>

      <div v-else class="space-y-3">
        <div
          v-if="ipAclMode === 'whitelist'"
          class="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3.5 py-2.5"
        >
          提示：白名单模式下，<strong>未列入下表的 IP 将无法登录 FTP</strong>，请确保已包含你的办公网段（如 <span class="font-mono">192.168.9.0/24</span>）。
        </div>

        <div class="flex items-center justify-between">
          <label class="text-xs font-medium text-slate-600">
            {{ ipAclMode === 'whitelist' ? '允许登录的 IP / 网段列表' : '禁止登录的 IP / 网段列表' }}（每行一条，支持 <span class="font-mono"># 备注</span>）
          </label>
          <button
            type="button"
            class="text-xs text-blue-600 hover:underline"
            @click="appendLocalhost"
          >
            + 添加 127.0.0.1
          </button>
        </div>

        <textarea
          v-model="ipAclText"
          rows="5"
          spellcheck="false"
          class="w-full p-3 text-xs font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
          placeholder="192.168.9.0/24 # 内网办公网段&#10;192.168.9.10 # 管理员电脑"
        />
      </div>
    </section>
  </div>
</template>
