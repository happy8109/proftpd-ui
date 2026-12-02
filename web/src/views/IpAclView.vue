<script setup lang="ts">
import {
  AlertTriangle,
  CheckCircle2,
  Save,
  Settings,
  ShieldAlert,
} from 'lucide-vue-next';
import { onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { api, type IpAclEntry, type IpAclMode, type ProftpdStatus } from '../api/client';

const router = useRouter();
const loading = ref(true);
const status = ref<ProftpdStatus | null>(null);
const ipAclPath = ref('/etc/proftpd/conf.d/ui-ip-acl.conf');
const ipAclMode = ref<IpAclMode>('disabled');
const ipAclText = ref('');
const saving = ref(false);
const feedback = ref<{ type: 'ok' | 'err'; text: string } | null>(null);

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

async function loadData() {
  loading.value = true;
  feedback.value = null;
  try {
    const st = await api.getProftpdStatus();
    status.value = st;
    if (st.configured && st.ok) {
      const res = await api.getIpAcl();
      ipAclPath.value = res.ipAclPath;
      ipAclMode.value = res.mode;
      ipAclText.value = entriesToText(res.entries);
    }
  } catch (err) {
    feedback.value = {
      type: 'err',
      text: err instanceof Error ? err.message : '加载 IP 黑白名单失败',
    };
  } finally {
    loading.value = false;
  }
}

onMounted(loadData);

async function saveIpAcl() {
  saving.value = true;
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
    saving.value = false;
  }
}

function appendLocalhost() {
  const current = ipAclText.value.trim();
  if (current.includes('127.0.0.1')) return;
  ipAclText.value = current ? `${current}\n127.0.0.1 # 本机回环` : '127.0.0.1 # 本机回环';
}
</script>

<template>
  <div v-if="loading" class="text-sm text-slate-400 py-10 text-center">正在读取 IP 访问控制配置...</div>

  <div
    v-else-if="!status?.configured"
    class="bg-white rounded-xl border border-slate-200 p-10 text-center"
  >
    <p class="text-slate-700 font-medium">尚未配置目标 FTP 服务器</p>
    <p class="text-sm text-slate-500 mt-1">请先前往“系统设置”填写 SSH 连接信息后再管理黑白名单。</p>
    <button
      type="button"
      class="mt-4 inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg"
      @click="router.push('/settings')"
    >
      <Settings class="w-4 h-4" />
      <span>前往系统设置</span>
    </button>
  </div>

  <div v-else class="space-y-5">
    <!-- Sudo Notice -->
    <div
      v-if="status.ok && !status.sudoOk"
      class="bg-amber-50 border border-amber-200 text-amber-800 rounded-xl px-4 py-3 text-sm flex items-start gap-2.5"
    >
      <AlertTriangle class="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
      <div>
        当前 SSH 账号尚未就绪 sudo 权限，保存黑白名单规则并重载 ProFTPD 需要 sudo 权限，请在“系统设置 -> 高级设置”中配置。
      </div>
    </div>

    <!-- Feedback -->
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

    <!-- IP Whitelist / Blacklist Card -->
    <section v-if="status.ok" class="bg-white rounded-xl border border-slate-200 p-6">
      <div class="flex flex-wrap items-center justify-between gap-3 mb-6">
        <div>
          <div class="flex items-center gap-2">
            <ShieldAlert class="w-4 h-4 text-blue-600" />
            <h2 class="text-base font-semibold text-slate-800">IP 访问控制（黑白名单）</h2>
          </div>
          <p class="text-xs text-slate-500 mt-0.5">
            基于 ProFTPD <span class="font-mono">&lt;Limit LOGIN&gt;</span>，独立写入
            <span class="font-mono">{{ ipAclPath }}</span>（保存时自动校验语法并重载生效）
          </p>
        </div>
        <button
          type="button"
          :disabled="saving"
          class="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-lg transition-colors"
          @click="saveIpAcl"
        >
          <Save class="w-4 h-4" />
          <span>{{ saving ? '校验并保存中...' : '保存并生效' }}</span>
        </button>
      </div>

      <!-- Mode Switch -->
      <div class="flex flex-wrap items-center gap-3 mb-5">
        <span class="text-sm font-medium text-slate-700">控制模式：</span>
        <div class="inline-flex bg-slate-100 p-1 rounded-lg">
          <button
            type="button"
            class="px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors"
            :class="ipAclMode === 'disabled' ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-500 hover:text-slate-800'"
            @click="ipAclMode = 'disabled'"
          >
            不限制
          </button>
          <button
            type="button"
            class="px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors"
            :class="ipAclMode === 'whitelist' ? 'bg-white text-emerald-700 shadow-sm' : 'text-slate-500 hover:text-slate-800'"
            @click="ipAclMode = 'whitelist'"
          >
            白名单（仅允许）
          </button>
          <button
            type="button"
            class="px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors"
            :class="ipAclMode === 'blacklist' ? 'bg-white text-red-700 shadow-sm' : 'text-slate-500 hover:text-slate-800'"
            @click="ipAclMode = 'blacklist'"
          >
            黑名单（禁止登录）
          </button>
        </div>
      </div>

      <div v-if="ipAclMode === 'disabled'" class="text-sm text-slate-500 bg-slate-50 border border-slate-200 rounded-lg px-4 py-4">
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
            {{ ipAclMode === 'whitelist' ? '允许登录的 IP / 网段列表' : '禁止登录的 IP / 网段列表' }}（每行一条，支持单 IP、CIDR 网段及 <span class="font-mono"># 备注</span>）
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
          rows="8"
          spellcheck="false"
          class="w-full p-3.5 text-xs font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
          placeholder="192.168.9.0/24 # 内网办公网段&#10;192.168.9.10 # 管理员电脑"
        />
      </div>
    </section>
  </div>
</template>
