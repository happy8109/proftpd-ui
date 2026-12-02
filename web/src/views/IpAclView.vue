<script setup lang="ts">
import {
  AlertTriangle,
  CheckCircle2,
  Pencil,
  Plus,
  Save,
  Settings,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-vue-next';
import { computed, onMounted, reactive, ref } from 'vue';
import { useRouter } from 'vue-router';
import { api, type IpAclEntry, type IpAclMode, type ProftpdStatus } from '../api/client';

const router = useRouter();
const loading = ref(true);
const status = ref<ProftpdStatus | null>(null);
const ipAclPath = ref('/etc/proftpd/conf.d/ui-ip-acl.conf');
const ipAclMode = ref<IpAclMode>('disabled');
const entries = ref<IpAclEntry[]>([]);
const dirty = ref(false);
const saving = ref(false);
const feedback = ref<{ type: 'ok' | 'err'; text: string } | null>(null);

// Modal state for Add / Edit IP rule
const modalOpen = ref(false);
const editingIndex = ref<number | null>(null);
const modalError = ref('');
const form = reactive<IpAclEntry>({
  target: '',
  note: '',
  enabled: true,
});

const activeCount = computed(() => entries.value.filter((e) => e.enabled).length);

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
      entries.value = res.entries.map((e) => ({
        target: e.target,
        note: e.note || '',
        enabled: e.enabled !== false,
      }));
      dirty.value = false;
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

function setMode(mode: IpAclMode) {
  if (ipAclMode.value === mode) return;
  ipAclMode.value = mode;
  dirty.value = true;
}

function openCreateModal() {
  editingIndex.value = null;
  modalError.value = '';
  form.target = '';
  form.note = '';
  form.enabled = true;
  modalOpen.value = true;
}

function openEditModal(idx: number) {
  const item = entries.value[idx];
  if (!item) return;
  editingIndex.value = idx;
  modalError.value = '';
  form.target = item.target;
  form.note = item.note;
  form.enabled = item.enabled;
  modalOpen.value = true;
}

function submitModal() {
  modalError.value = '';
  const target = form.target.trim();
  if (!target) {
    modalError.value = '请输入 IP 地址或 CIDR 网段';
    return;
  }

  const duplicateIdx = entries.value.findIndex(
    (e, i) => e.target === target && i !== editingIndex.value
  );
  if (duplicateIdx >= 0) {
    modalError.value = `规则 ${target} 已存在，请勿重复添加`;
    return;
  }

  const nextEntry: IpAclEntry = {
    target,
    note: form.note.trim(),
    enabled: form.enabled,
  };

  if (editingIndex.value !== null) {
    entries.value[editingIndex.value] = nextEntry;
  } else {
    entries.value.push(nextEntry);
  }

  dirty.value = true;
  modalOpen.value = false;
}

function toggleEnabled(idx: number) {
  const item = entries.value[idx];
  if (!item) return;
  item.enabled = !item.enabled;
  dirty.value = true;
}

function removeEntry(idx: number) {
  const item = entries.value[idx];
  if (!item) return;
  if (!window.confirm(`确认删除规则 “${item.target}” 吗？`)) return;
  entries.value.splice(idx, 1);
  dirty.value = true;
}

function appendLocalhost() {
  if (entries.value.some((e) => e.target === '127.0.0.1')) {
    feedback.value = { type: 'ok', text: '127.0.0.1 已在规则列表中' };
    return;
  }
  entries.value.push({ target: '127.0.0.1', note: '本机回环', enabled: true });
  dirty.value = true;
}

async function saveIpAcl() {
  saving.value = true;
  feedback.value = null;
  try {
    const res = await api.saveIpAcl({
      mode: ipAclMode.value,
      entries: entries.value,
    });
    ipAclMode.value = res.mode;
    entries.value = res.entries.map((e) => ({
      target: e.target,
      note: e.note || '',
      enabled: e.enabled !== false,
    }));
    dirty.value = false;
    feedback.value = { type: 'ok', text: 'IP 访问控制规则已备份、语法校验通过并重载生效' };
  } catch (err) {
    feedback.value = { type: 'err', text: err instanceof Error ? err.message : '保存 IP 规则失败' };
  } finally {
    saving.value = false;
  }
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
    <section v-if="status.ok" class="bg-white rounded-xl border border-slate-200 overflow-hidden">
      <!-- Header -->
      <div class="p-6 pb-5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div class="flex items-center gap-2">
            <ShieldAlert class="w-4 h-4 text-blue-600" />
            <h2 class="text-base font-semibold text-slate-800">IP 访问控制（黑白名单）</h2>
            <span
              v-if="dirty"
              class="px-2 py-0.5 text-[11px] font-medium rounded-full bg-amber-50 text-amber-700 border border-amber-200"
            >
              有未保存更改
            </span>
          </div>
          <p class="text-xs text-slate-500 mt-0.5">
            基于 ProFTPD <span class="font-mono">&lt;Limit LOGIN&gt;</span>，独立写入
            <span class="font-mono">{{ ipAclPath }}</span>（保存时自动校验语法并重载生效）
          </p>
        </div>

        <button
          type="button"
          :disabled="saving"
          class="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white rounded-lg transition-colors disabled:opacity-50"
          :class="dirty ? 'bg-blue-600 hover:bg-blue-700 shadow-sm' : 'bg-slate-800 hover:bg-slate-900'"
          @click="saveIpAcl"
        >
          <Save class="w-4 h-4" />
          <span>{{ saving ? '校验并保存中...' : '保存并生效' }}</span>
        </button>
      </div>

      <!-- Mode Switch + Actions -->
      <div class="px-6 py-4 bg-slate-50/50 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
        <div class="flex flex-wrap items-center gap-3">
          <span class="text-sm font-medium text-slate-700">控制模式：</span>
          <div class="inline-flex bg-slate-200/70 p-1 rounded-lg">
            <button
              type="button"
              class="px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors"
              :class="ipAclMode === 'disabled' ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-600 hover:text-slate-900'"
              @click="setMode('disabled')"
            >
              不限制
            </button>
            <button
              type="button"
              class="px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors"
              :class="ipAclMode === 'whitelist' ? 'bg-white text-emerald-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'"
              @click="setMode('whitelist')"
            >
              白名单（仅允许）
            </button>
            <button
              type="button"
              class="px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors"
              :class="ipAclMode === 'blacklist' ? 'bg-white text-red-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'"
              @click="setMode('blacklist')"
            >
              黑名单（禁止登录）
            </button>
          </div>
        </div>

        <div class="flex items-center gap-2">
          <button
            type="button"
            class="px-3 py-1.5 text-xs font-medium text-slate-600 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg"
            @click="appendLocalhost"
          >
            + 添加 127.0.0.1
          </button>
          <button
            type="button"
            class="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg"
            @click="openCreateModal"
          >
            <Plus class="w-3.5 h-3.5" />
            <span>新增规则</span>
          </button>
        </div>
      </div>

      <!-- Mode hint banner -->
      <div
        v-if="ipAclMode === 'disabled'"
        class="mx-6 mt-4 text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2.5"
      >
        当前为<strong>不限制</strong>模式，下方规则已保留但暂不生效；所有网络地址均可正常登录 FTP。
      </div>
      <div
        v-else-if="ipAclMode === 'whitelist'"
        class="mx-6 mt-4 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3.5 py-2.5"
      >
        提示：白名单模式下，<strong>只有下表中“已启用”的 IP / 网段可以登录</strong>（当前已启用 {{ activeCount }} 条），请确保已包含你的办公网段（如 <span class="font-mono">192.168.9.0/24</span>）。
      </div>
      <div
        v-else
        class="mx-6 mt-4 text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2.5"
      >
        黑名单模式下，下表中<strong>“已启用”</strong>的 IP / 网段将被禁止登录 FTP（当前已启用 {{ activeCount }} 条）。
      </div>

      <!-- Rules Table -->
      <div class="p-6 pt-4">
        <div v-if="entries.length === 0" class="py-10 text-center text-sm text-slate-400 border border-dashed border-slate-200 rounded-xl">
          暂无 IP 规则，点击右上角“新增规则”添加单 IP（如 192.168.9.10）或网段（如 192.168.9.0/24）。
        </div>

        <div v-else class="border border-slate-200 rounded-xl overflow-hidden">
          <table class="w-full text-sm">
            <thead class="bg-slate-50 border-b border-slate-200 text-left text-xs text-slate-500">
              <tr>
                <th class="py-2.5 px-4 font-medium">IP / 网段</th>
                <th class="py-2.5 px-4 font-medium">备注</th>
                <th class="py-2.5 px-4 font-medium w-28">状态</th>
                <th class="py-2.5 px-4 font-medium text-right w-40">操作</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-100">
              <tr
                v-for="(item, idx) in entries"
                :key="item.target"
                class="hover:bg-slate-50/70 transition-colors"
                :class="{ 'opacity-60 bg-slate-50/40': !item.enabled }"
              >
                <td class="py-3 px-4 font-mono text-sm text-slate-800">{{ item.target }}</td>
                <td class="py-3 px-4 text-slate-500">{{ item.note || '-' }}</td>
                <td class="py-3 px-4">
                  <button
                    type="button"
                    class="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs rounded-full font-medium transition-colors"
                    :class="
                      item.enabled
                        ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                        : 'bg-slate-100 text-slate-500 hover:bg-slate-200'
                    "
                    :title="item.enabled ? '点击停用' : '点击启用'"
                    @click="toggleEnabled(idx)"
                  >
                    <span
                      class="w-1.5 h-1.5 rounded-full"
                      :class="item.enabled ? 'bg-emerald-500' : 'bg-slate-400'"
                    />
                    <span>{{ item.enabled ? '已启用' : '已停用' }}</span>
                  </button>
                </td>
                <td class="py-3 px-4 text-right whitespace-nowrap">
                  <div class="inline-flex items-center gap-1">
                    <button
                      type="button"
                      class="px-2 py-1 text-xs text-slate-600 hover:text-blue-600 hover:bg-blue-50 rounded"
                      @click="toggleEnabled(idx)"
                    >
                      {{ item.enabled ? '停用' : '启用' }}
                    </button>
                    <button
                      type="button"
                      class="p-1.5 text-slate-500 hover:text-blue-600 hover:bg-slate-100 rounded"
                      title="编辑"
                      @click="openEditModal(idx)"
                    >
                      <Pencil class="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      class="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded"
                      title="删除"
                      @click="removeEntry(idx)"
                    >
                      <Trash2 class="w-3.5 h-3.5" />
                    </button>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </section>

    <!-- Add / Edit IP Rule Modal -->
    <div
      v-if="modalOpen"
      class="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
      @click.self="modalOpen = false"
    >
      <div class="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-md p-6">
        <div class="flex items-center justify-between mb-4">
          <h3 class="text-base font-semibold text-slate-800">
            {{ editingIndex !== null ? '编辑 IP 规则' : '新增 IP 规则' }}
          </h3>
          <button type="button" class="text-slate-400 hover:text-slate-600" @click="modalOpen = false">
            <X class="w-5 h-5" />
          </button>
        </div>

        <form class="space-y-4" @submit.prevent="submitModal">
          <div>
            <label class="block text-sm font-medium text-slate-700 mb-1">IP 地址或 CIDR 网段</label>
            <input
              v-model="form.target"
              type="text"
              required
              placeholder="例如 192.168.9.10 或 192.168.9.0/24"
              class="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          <div>
            <label class="block text-sm font-medium text-slate-700 mb-1">备注（可选）</label>
            <input
              v-model="form.note"
              type="text"
              placeholder="例如 办公内网 / 财务电脑"
              class="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          <label class="flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
            <input v-model="form.enabled" type="checkbox" class="w-4 h-4 accent-blue-600" />
            <span>立即启用该规则</span>
          </label>

          <div
            v-if="modalError"
            class="text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2"
          >
            {{ modalError }}
          </div>

          <div class="flex justify-end gap-2 pt-2">
            <button
              type="button"
              class="px-4 py-2 text-sm text-slate-600 hover:bg-slate-100 rounded-lg"
              @click="modalOpen = false"
            >
              取消
            </button>
            <button
              type="submit"
              class="px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg"
            >
              {{ editingIndex !== null ? '确定修改' : '确定添加' }}
            </button>
          </div>
        </form>
      </div>
    </div>
  </div>
</template>
