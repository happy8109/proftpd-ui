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
  ShieldCheck,
  Sparkles,
} from 'lucide-vue-next';
import { onMounted, reactive, ref } from 'vue';
import { useRouter } from 'vue-router';
import { api, type ProftpdStatus, type StructuredProftpdConfig } from '../api/client';

const router = useRouter();
const loading = ref(true);
const status = ref<ProftpdStatus | null>(null);
const configPath = ref('');
const rawConfig = ref('');
const showAdvanced = ref(false);
const showRawEditor = ref(false);

const saving = ref(false);
const acting = ref(false);
const feedback = ref<{ type: 'ok' | 'err'; text: string } | null>(null);

const form = reactive<StructuredProftpdConfig>({
  disableIPv6: true,
  defaultRootHome: true,
  allowOverwrite: true,
  windowsEncoding: true,
  useEncoding: 'utf-8 gbk',
  passivePortStart: 39000,
  passivePortEnd: 40000,
  maxClients: null,
  disableReverseDNS: false,
  disableDelayEngine: false,
  allowStoreRestart: false,
  disableWtmpLog: false,
  maxInstances: null,
  timeoutIdle: null,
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
  form.disableReverseDNS = s.disableReverseDNS;
  form.disableDelayEngine = s.disableDelayEngine;
  form.allowStoreRestart = s.allowStoreRestart;
  form.disableWtmpLog = s.disableWtmpLog;
  form.maxInstances = s.maxInstances;
  form.timeoutIdle = s.timeoutIdle;
  form.umask = s.umask;
  form.requireValidShell = s.requireValidShell;
}

function applyLanPreset() {
  form.disableReverseDNS = true;
  form.disableDelayEngine = true;
  form.allowStoreRestart = true;
  form.disableWtmpLog = true;
  form.disableIPv6 = true;
  form.windowsEncoding = true;
  if (!form.maxInstances || form.maxInstances < 100) {
    form.maxInstances = 100;
  }
  if (!form.timeoutIdle) {
    form.timeoutIdle = 300;
  }
  feedback.value = {
    type: 'ok',
    text: '已预填局域网优化参数（关闭反向 DNS、关闭登录延迟、开启断点续传、关闭 wtmp、MaxInstances=100、TimeoutIdle=300），请点击「保存并生效」应用。',
  };
}

async function loadData() {
  loading.value = true;
  feedback.value = null;
  try {
    const st = await api.getProftpdStatus();
    status.value = st;
    if (st.configured && st.ok) {
      const cfg = await api.getProftpdConfig();
      configPath.value = cfg.configPath;
      rawConfig.value = cfg.raw;
      applyStructured(cfg.structured);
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
        maxInstances: form.maxInstances ? Number(form.maxInstances) : null,
        timeoutIdle: form.timeoutIdle ? Number(form.timeoutIdle) : null,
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
      <div class="flex flex-wrap items-center justify-between gap-3 mb-6">
        <div>
          <h2 class="text-base font-semibold text-slate-800">常用配置</h2>
          <p class="text-xs text-slate-500 mt-0.5">
            配置文件：<span class="font-mono">{{ configPath }}</span>（保存时自动备份并校验语法）
          </p>
        </div>
        <div class="flex items-center gap-2">
          <button
            type="button"
            class="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg transition-colors"
            @click="applyLanPreset"
          >
            <Sparkles class="w-3.5 h-3.5" />
            <span>一键填充局域网优化</span>
          </button>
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

        <!-- Disable Reverse DNS -->
        <div class="py-4 flex items-center justify-between gap-4">
          <div>
            <div class="text-sm font-medium text-slate-800">关闭反向 DNS 解析 (UseReverseDNS off)</div>
            <div class="text-xs text-slate-500 mt-0.5">无互联网局域网必选：避免客户端建连时等待外网 DNS 超时卡顿 5–15 秒</div>
          </div>
          <input v-model="form.disableReverseDNS" type="checkbox" class="w-4 h-4 accent-blue-600 cursor-pointer" />
        </div>

        <!-- Disable DelayEngine -->
        <div class="py-4 flex items-center justify-between gap-4">
          <div>
            <div class="text-sm font-medium text-slate-800">关闭登录防时序延迟 (DelayEngine off)</div>
            <div class="text-xs text-slate-500 mt-0.5">内网可信环境推荐开启：消除 Windows 资源管理器频繁短连接的额外延迟</div>
          </div>
          <input v-model="form.disableDelayEngine" type="checkbox" class="w-4 h-4 accent-blue-600 cursor-pointer" />
        </div>

        <!-- AllowStoreRestart -->
        <div class="py-4 flex items-center justify-between gap-4">
          <div>
            <div class="text-sm font-medium text-slate-800">允许断点续传 (AllowStoreRestart)</div>
            <div class="text-xs text-slate-500 mt-0.5">大文件上传中途因网络抖动中断时，支持客户端从断点继续传输</div>
          </div>
          <input v-model="form.allowStoreRestart" type="checkbox" class="w-4 h-4 accent-blue-600 cursor-pointer" />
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
          <span>高级设置（连接池与超时、Umask、Shell 校验、原始配置文件）</span>
        </button>

        <div v-if="showAdvanced" class="mt-4 space-y-4 bg-slate-50 p-4 rounded-lg border border-slate-200">
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label class="block text-xs font-medium text-slate-600 mb-1">
                最大服务进程数 (MaxInstances)
              </label>
              <input
                v-model.number="form.maxInstances"
                type="number"
                min="1"
                placeholder="默认 30（多用户建议 100）"
                class="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
              />
            </div>
            <div>
              <label class="block text-xs font-medium text-slate-600 mb-1">
                空闲连接超时秒数 (TimeoutIdle)
              </label>
              <input
                v-model.number="form.timeoutIdle"
                type="number"
                min="10"
                placeholder="默认 1200（内网建议 300）"
                class="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
              />
            </div>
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
                <div class="text-xs font-medium text-slate-700">关闭系统 wtmp 登录日志 (WtmpLog off)</div>
                <div class="text-[11px] text-slate-400">虚拟用户模式建议关闭</div>
              </div>
              <input v-model="form.disableWtmpLog" type="checkbox" class="w-4 h-4 accent-blue-600" />
            </div>
            <div class="flex items-center justify-between bg-white px-3 py-2 rounded-lg border border-slate-200 sm:col-span-2">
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
  </div>
</template>
