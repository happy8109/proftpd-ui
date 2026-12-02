<script setup lang="ts">
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Globe,
  HardDrive,
  Loader2,
  RefreshCw,
  Rocket,
  WifiOff,
  X,
  XCircle,
} from 'lucide-vue-next';
import { reactive, ref, watch } from 'vue';
import { api, type ProftpdEnvCheck } from '../api/client';

const props = defineProps<{
  open: boolean;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'completed'): void;
}>();

const step = ref<1 | 2 | 3>(1);
const checking = ref(false);
const installing = ref(false);
const submitting = ref(false);
const env = ref<ProftpdEnvCheck | null>(null);
const errorMsg = ref('');
const installLog = ref('');
const doneMsg = ref('');

// Step 2: Network environment branch
const isOfflineLan = ref(true);
const lanOptions = reactive({
  disableReverseDNS: true,
  disableDelayEngine: true,
  allowStoreRestart: true,
  disableWtmpLog: true,
  disableIPv6: true,
  maxInstances: 100,
  timeoutIdle: 300,
});

// Step 3: Base config & initial FTP account
const setupForm = reactive({
  ftpRoot: '/srv/ftp',
  passivePortStart: 39000,
  passivePortEnd: 40000,
  windowsEncoding: true,
  createInitUser: true,
  initUsername: 'ftpadmin',
  initPassword: '',
});

async function runEnvCheck() {
  checking.value = true;
  errorMsg.value = '';
  try {
    const res = await api.checkProftpdEnv();
    env.value = res;
    if (res.hasPasswdFile) {
      setupForm.createInitUser = false;
    }
  } catch (err) {
    errorMsg.value = err instanceof Error ? err.message : '环境检测失败';
  } finally {
    checking.value = false;
  }
}

watch(
  () => props.open,
  (isOpen) => {
    if (isOpen) {
      step.value = 1;
      errorMsg.value = '';
      installLog.value = '';
      doneMsg.value = '';
      runEnvCheck();
    }
  },
  { immediate: true }
);

async function handleInstall() {
  installing.value = true;
  errorMsg.value = '';
  installLog.value = '';
  try {
    const res = await api.installProftpd();
    installLog.value = res.output || '安装完成';
    await runEnvCheck();
  } catch (err) {
    errorMsg.value = err instanceof Error ? err.message : '安装失败';
  } finally {
    installing.value = false;
  }
}

async function handleFinishSetup() {
  submitting.value = true;
  errorMsg.value = '';
  try {
    const res = await api.runProftpdSetupWizard({
      isOfflineLan: isOfflineLan.value,
      lanOptions: isOfflineLan.value ? { ...lanOptions } : undefined,
      ftpRoot: setupForm.ftpRoot,
      passivePortStart: Number(setupForm.passivePortStart) || 39000,
      passivePortEnd: Number(setupForm.passivePortEnd) || 40000,
      windowsEncoding: setupForm.windowsEncoding,
      createInitUser: setupForm.createInitUser,
      initUsername: setupForm.initUsername,
      initPassword: setupForm.initPassword,
    });
    doneMsg.value = `ProFTPD 已完成标准化配置并启动！（根目录：${res.ftpRoot}）`;
    emit('completed');
  } catch (err) {
    errorMsg.value = err instanceof Error ? err.message : '初始化失败';
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <div
    v-if="open"
    class="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
    @click.self="emit('close')"
  >
    <div class="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-2xl flex flex-col max-h-[88vh]">
      <!-- Header -->
      <div class="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
        <div class="flex items-center gap-2.5">
          <div class="w-8 h-8 rounded-lg bg-blue-600 text-white flex items-center justify-center">
            <HardDrive class="w-4 h-4" />
          </div>
          <div>
            <h3 class="text-base font-semibold text-slate-800">ProFTPD 一键安装与初始化向导</h3>
            <p class="text-xs text-slate-500">适用于 Debian / Ubuntu（apt 系）服务器</p>
          </div>
        </div>
        <button type="button" class="text-slate-400 hover:text-slate-600" @click="emit('close')">
          <X class="w-5 h-5" />
        </button>
      </div>

      <!-- Step Indicator -->
      <div class="px-6 py-3 bg-slate-50 border-b border-slate-100 flex items-center gap-4 text-xs">
        <span :class="step === 1 ? 'font-semibold text-blue-700' : 'text-slate-500'">
          1. 环境检测与安装
        </span>
        <span class="text-slate-300">›</span>
        <span :class="step === 2 ? 'font-semibold text-blue-700' : 'text-slate-500'">
          2. 网络环境与优化分支
        </span>
        <span class="text-slate-300">›</span>
        <span :class="step === 3 ? 'font-semibold text-blue-700' : 'text-slate-500'">
          3. 目录权限与启动
        </span>
      </div>

      <!-- Body -->
      <div class="p-6 overflow-y-auto space-y-4 flex-1">
        <div
          v-if="errorMsg"
          class="bg-red-50 border border-red-200 text-red-700 rounded-xl px-4 py-3 text-xs whitespace-pre-wrap flex items-start gap-2"
        >
          <AlertTriangle class="w-4 h-4 shrink-0 mt-0.5 text-red-500" />
          <span>{{ errorMsg }}</span>
        </div>

        <div
          v-if="doneMsg"
          class="bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl px-4 py-3 text-sm flex items-center gap-2"
        >
          <CheckCircle2 class="w-5 h-5 text-emerald-600 shrink-0" />
          <span>{{ doneMsg }}</span>
        </div>

        <!-- Step 1: Env check & apt install -->
        <template v-if="step === 1">
          <div v-if="checking" class="py-10 text-center text-sm text-slate-400 flex items-center justify-center gap-2">
            <Loader2 class="w-4 h-4 animate-spin" />
            <span>正在检测目标服务器环境...</span>
          </div>

          <div v-else-if="env && !env.configured" class="py-8 text-center text-sm text-slate-500">
            尚未配置目标服务器 SSH 连接信息，请先在「系统设置」中填写并保存 SSH 连接。
          </div>

          <div v-else-if="env" class="space-y-4">
            <div class="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
              <div class="p-3 rounded-xl border border-slate-200 bg-slate-50/60">
                <div class="text-slate-400">操作系统</div>
                <div class="font-medium text-slate-800 mt-1 truncate" :title="env.osPrettyName">
                  {{ env.osPrettyName }}
                </div>
              </div>
              <div class="p-3 rounded-xl border border-slate-200 bg-slate-50/60">
                <div class="text-slate-400">ProFTPD 状态</div>
                <div class="mt-1 flex items-center gap-1.5 font-medium">
                  <CheckCircle2 v-if="env.proftpdInstalled" class="w-3.5 h-3.5 text-emerald-600" />
                  <XCircle v-else class="w-3.5 h-3.5 text-red-500" />
                  <span :class="env.proftpdInstalled ? 'text-emerald-700' : 'text-red-600'">
                    {{ env.proftpdInstalled ? '已安装' : '未安装' }}
                  </span>
                </div>
              </div>
              <div class="p-3 rounded-xl border border-slate-200 bg-slate-50/60">
                <div class="text-slate-400">sudo 权限</div>
                <div class="mt-1 flex items-center gap-1.5 font-medium">
                  <CheckCircle2 v-if="env.sudoOk" class="w-3.5 h-3.5 text-emerald-600" />
                  <AlertTriangle v-else class="w-3.5 h-3.5 text-amber-500" />
                  <span :class="env.sudoOk ? 'text-emerald-700' : 'text-amber-700'">
                    {{ env.sudoOk ? '已就绪' : '需要配置' }}
                  </span>
                </div>
              </div>
              <div class="p-3 rounded-xl border border-slate-200 bg-slate-50/60">
                <div class="text-slate-400">ACL 工具 (setfacl)</div>
                <div class="mt-1 font-medium" :class="env.hasAcl ? 'text-emerald-700' : 'text-amber-600'">
                  {{ env.hasAcl ? '已安装' : '未安装' }}
                </div>
              </div>
              <div class="p-3 rounded-xl border border-slate-200 bg-slate-50/60">
                <div class="text-slate-400">OpenSSL</div>
                <div class="mt-1 font-medium" :class="env.hasOpenssl ? 'text-emerald-700' : 'text-amber-600'">
                  {{ env.hasOpenssl ? '已安装' : '未安装' }}
                </div>
              </div>
              <div class="p-3 rounded-xl border border-slate-200 bg-slate-50/60">
                <div class="text-slate-400">已有配置 / 账号</div>
                <div class="mt-1 font-medium text-slate-700">
                  {{ env.hasCustomConf || env.hasPasswdFile ? '检测到历史文件' : '全新环境' }}
                </div>
              </div>
            </div>

            <div
              v-if="!env.proftpdInstalled || !env.hasAcl || !env.hasOpenssl"
              class="p-4 rounded-xl border border-blue-200 bg-blue-50/50 space-y-3"
            >
              <div class="text-sm font-medium text-slate-800">
                检测到缺少必要组件（ProFTPD / acl / openssl）
              </div>
              <p class="text-xs text-slate-600">
                若服务器可联网或已配置内网 apt 源，可点击下方按钮一键安装；若为离线环境且已手动安装，可直接进入下一步。
              </p>
              <div class="flex items-center gap-2">
                <button
                  type="button"
                  :disabled="installing || !env.hasApt || !env.sudoOk"
                  class="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-lg"
                  @click="handleInstall"
                >
                  <Loader2 v-if="installing" class="w-3.5 h-3.5 animate-spin" />
                  <Download v-else class="w-3.5 h-3.5" />
                  <span>{{ installing ? '正在执行 apt-get 安装...' : '一键安装 ProFTPD 及依赖' }}</span>
                </button>
                <button
                  type="button"
                  class="inline-flex items-center gap-1 px-3 py-2 text-xs text-slate-600 hover:bg-slate-100 rounded-lg"
                  @click="runEnvCheck"
                >
                  <RefreshCw class="w-3.5 h-3.5" />
                  <span>重新检测</span>
                </button>
              </div>
              <pre
                v-if="installLog"
                class="mt-2 p-2.5 text-[11px] font-mono bg-slate-900 text-slate-100 rounded-lg max-h-36 overflow-y-auto whitespace-pre-wrap"
              >{{ installLog }}</pre>
            </div>

            <div
              v-else
              class="p-3.5 rounded-xl border border-emerald-200 bg-emerald-50 text-xs text-emerald-800 flex items-center justify-between"
            >
              <span>核心软件包已就绪（{{ env.proftpdVersion }}），可继续进行标准化配置与权限初始化。</span>
              <button type="button" class="text-emerald-700 underline shrink-0 ml-2" @click="runEnvCheck">
                刷新检测
              </button>
            </div>
          </div>
        </template>

        <!-- Step 2: Offline LAN Question & Optimization Branch -->
        <template v-else-if="step === 2">
          <div class="space-y-4">
            <div>
              <div class="text-sm font-semibold text-slate-800 mb-2">
                目标服务器是否处于无互联网的局域网环境？
              </div>
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  class="p-4 rounded-xl border text-left transition-colors flex items-start gap-3"
                  :class="
                    isOfflineLan
                      ? 'border-blue-500 bg-blue-50/50 ring-1 ring-blue-500'
                      : 'border-slate-200 hover:bg-slate-50'
                  "
                  @click="isOfflineLan = true"
                >
                  <WifiOff class="w-5 h-5 text-blue-600 shrink-0 mt-0.5" />
                  <div>
                    <div class="text-sm font-medium text-slate-800">是，无互联网局域网</div>
                    <div class="text-xs text-slate-500 mt-1">
                      自动启用防 DNS 卡顿、消除登录延迟、高并发等内网优化项
                    </div>
                  </div>
                </button>

                <button
                  type="button"
                  class="p-4 rounded-xl border text-left transition-colors flex items-start gap-3"
                  :class="
                    !isOfflineLan
                      ? 'border-blue-500 bg-blue-50/50 ring-1 ring-blue-500'
                      : 'border-slate-200 hover:bg-slate-50'
                  "
                  @click="isOfflineLan = false"
                >
                  <Globe class="w-5 h-5 text-slate-500 shrink-0 mt-0.5" />
                  <div>
                    <div class="text-sm font-medium text-slate-800">否，常规网络环境</div>
                    <div class="text-xs text-slate-500 mt-1">
                      仅应用基础安全与 Windows 中文编码配置，保持标准默认超时
                    </div>
                  </div>
                </button>
              </div>
            </div>

            <!-- Offline LAN Optimization Branch -->
            <div
              v-if="isOfflineLan"
              class="p-4 rounded-xl border border-blue-200 bg-slate-50 space-y-3"
            >
              <div class="text-xs font-semibold text-blue-800">局域网专项优化选项（已默认推荐勾选）</div>
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                <label class="flex items-center gap-2 bg-white p-2.5 rounded-lg border border-slate-200 cursor-pointer">
                  <input v-model="lanOptions.disableReverseDNS" type="checkbox" class="accent-blue-600" />
                  <span>关闭反向 DNS 解析 (防卡顿 5–15s)</span>
                </label>
                <label class="flex items-center gap-2 bg-white p-2.5 rounded-lg border border-slate-200 cursor-pointer">
                  <input v-model="lanOptions.disableDelayEngine" type="checkbox" class="accent-blue-600" />
                  <span>关闭登录防时序延迟 (DelayEngine off)</span>
                </label>
                <label class="flex items-center gap-2 bg-white p-2.5 rounded-lg border border-slate-200 cursor-pointer">
                  <input v-model="lanOptions.allowStoreRestart" type="checkbox" class="accent-blue-600" />
                  <span>允许断点续传 (AllowStoreRestart)</span>
                </label>
                <label class="flex items-center gap-2 bg-white p-2.5 rounded-lg border border-slate-200 cursor-pointer">
                  <input v-model="lanOptions.disableWtmpLog" type="checkbox" class="accent-blue-600" />
                  <span>关闭系统 wtmp 日志 (WtmpLog off)</span>
                </label>
                <label class="flex items-center gap-2 bg-white p-2.5 rounded-lg border border-slate-200 cursor-pointer">
                  <input v-model="lanOptions.disableIPv6" type="checkbox" class="accent-blue-600" />
                  <span>禁用 IPv6 (UseIPv6 off)</span>
                </label>
                <div class="flex items-center justify-between bg-white px-2.5 py-2 rounded-lg border border-slate-200">
                  <span>最大进程数 / 超时(秒)</span>
                  <div class="flex items-center gap-1">
                    <input
                      v-model.number="lanOptions.maxInstances"
                      type="number"
                      class="w-14 px-1.5 py-0.5 border border-slate-300 rounded text-center"
                    />
                    <span>/</span>
                    <input
                      v-model.number="lanOptions.timeoutIdle"
                      type="number"
                      class="w-14 px-1.5 py-0.5 border border-slate-300 rounded text-center"
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>
        </template>

        <!-- Step 3: FTP Root, Initial User & ACL Initialization -->
        <template v-else>
          <div class="space-y-4">
            <div
              v-if="env?.hasCustomConf || env?.hasPasswdFile"
              class="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-800"
            >
              检测到服务器已有配置或用户文件，初始化时将<strong>自动备份原 custom.conf</strong>，并默认保留已有虚拟用户账号。
            </div>

            <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label class="block text-xs font-medium text-slate-700 mb-1">FTP 根目录路径</label>
                <input
                  v-model="setupForm.ftpRoot"
                  type="text"
                  placeholder="/srv/ftp"
                  class="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                />
                <p class="text-[11px] text-slate-400 mt-1">自动创建目录并配置 setfacl 默认继承权限</p>
              </div>

              <div>
                <label class="block text-xs font-medium text-slate-700 mb-1">被动模式端口段</label>
                <div class="flex items-center gap-2">
                  <input
                    v-model.number="setupForm.passivePortStart"
                    type="number"
                    class="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg text-center"
                  />
                  <span class="text-slate-400">–</span>
                  <input
                    v-model.number="setupForm.passivePortEnd"
                    type="number"
                    class="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg text-center"
                  />
                </div>
              </div>
            </div>

            <label class="flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
              <input v-model="setupForm.windowsEncoding" type="checkbox" class="w-4 h-4 accent-blue-600" />
              <span>启用 Windows 中文编码兼容（UTF-8 / GBK）</span>
            </label>

            <div class="pt-3 border-t border-slate-100 space-y-3">
              <div>
                <label class="flex items-center gap-2 text-sm font-medium text-slate-800 cursor-pointer">
                  <input v-model="setupForm.createInitUser" type="checkbox" class="w-4 h-4 accent-blue-600" />
                  <span>同时创建（或重置）一个 FTP 客户端连接账号</span>
                </label>
                <p class="text-[11px] text-slate-400 mt-1 pl-6">
                  用于 Windows 资源管理器等客户端连接 FTP 服务器（写入 ftpd.passwd，非本 Web 管理面板的登录账号）
                </p>
              </div>

              <div v-if="setupForm.createInitUser" class="grid grid-cols-1 sm:grid-cols-2 gap-3 pl-6">
                <div>
                  <label class="block text-xs text-slate-600 mb-1">FTP 客户端用户名</label>
                  <input
                    v-model="setupForm.initUsername"
                    type="text"
                    placeholder="ftpadmin"
                    class="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label class="block text-xs text-slate-600 mb-1">FTP 客户端密码（至少 4 位）</label>
                  <input
                    v-model="setupForm.initPassword"
                    type="password"
                    placeholder="请输入连接密码"
                    class="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>
            </div>
          </div>
        </template>
      </div>

      <!-- Footer -->
      <div class="px-6 py-4 border-t border-slate-100 bg-slate-50/70 rounded-b-2xl flex items-center justify-between">
        <button
          v-if="step > 1 && !doneMsg"
          type="button"
          class="px-4 py-2 text-sm text-slate-600 hover:bg-slate-200/70 rounded-lg"
          @click="step = (step - 1) as 1 | 2"
        >
          上一步
        </button>
        <span v-else />

        <div class="flex items-center gap-2">
          <button
            type="button"
            class="px-4 py-2 text-sm text-slate-600 hover:bg-slate-200/70 rounded-lg"
            @click="emit('close')"
          >
            {{ doneMsg ? '完成并关闭' : '稍后再说' }}
          </button>

          <button
            v-if="step < 3"
            type="button"
            :disabled="checking || (step === 1 && (!env?.configured || !env?.sudoOk))"
            class="px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-lg"
            @click="step = (step + 1) as 2 | 3"
          >
            下一步
          </button>

          <button
            v-else-if="!doneMsg"
            type="button"
            :disabled="submitting"
            class="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-lg"
            @click="handleFinishSetup"
          >
            <Loader2 v-if="submitting" class="w-4 h-4 animate-spin" />
            <Rocket v-else class="w-4 h-4" />
            <span>{{ submitting ? '正在配置并启动...' : '一键配置并启动服务' }}</span>
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
