<script setup lang="ts">
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Plus,
  Shield,
  X,
} from 'lucide-vue-next';
import { ref, watch } from 'vue';
import { api, type AccessLevel, type FileAclResponse } from '../api/client';

const props = defineProps<{
  open: boolean;
  targetPath: string;
  isDirectory: boolean;
  initialMode?: string;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'saved', message: string): void;
}>();

interface EditableUserRow {
  name: string;
  isOwner: boolean;
  virtualUsers: string[];
  hasDefault: boolean;
  selection: AccessLevel | 'inherit';
  originalSelection: AccessLevel | 'inherit';
}

const loading = ref(false);
const saving = ref(false);
const errorMsg = ref('');
const aclData = ref<FileAclResponse | null>(null);
const rows = ref<EditableUserRow[]>([]);
const otherAccess = ref<AccessLevel>('ro');
const recursive = ref(true);

const newUserName = ref('');
const newUserAccess = ref<AccessLevel>('rw');

const showChmod = ref(false);
const chmodMode = ref('775');
const chmodRecursive = ref(false);

async function loadAcl() {
  if (!props.open || !props.targetPath) return;
  loading.value = true;
  errorMsg.value = '';
  aclData.value = null;
  showChmod.value = false;
  chmodMode.value = props.initialMode || (props.isDirectory ? '775' : '664');
  recursive.value = props.isDirectory;

  try {
    const res = await api.getFileAcl(props.targetPath);
    aclData.value = res;
    otherAccess.value = res.otherAccess;
    rows.value = res.entries.map((entry) => {
      const sel: AccessLevel | 'inherit' =
        entry.explicit || entry.isOwner ? entry.access : 'inherit';
      return {
        name: entry.name,
        isOwner: entry.isOwner,
        virtualUsers: entry.virtualUsers,
        hasDefault: entry.hasDefault,
        selection: sel,
        originalSelection: sel,
      };
    });
  } catch (err) {
    errorMsg.value = err instanceof Error ? err.message : '读取权限信息失败';
  } finally {
    loading.value = false;
  }
}

watch(
  () => [props.open, props.targetPath],
  () => {
    if (props.open) loadAcl();
  },
  { immediate: true }
);

function addUserRow() {
  const name = newUserName.value.trim();
  if (!name) return;
  const existing = rows.value.find((r) => r.name === name);
  if (existing) {
    existing.selection = newUserAccess.value;
  } else {
    rows.value.push({
      name,
      isOwner: false,
      virtualUsers: [],
      hasDefault: false,
      selection: newUserAccess.value,
      originalSelection: 'inherit',
    });
  }
  newUserName.value = '';
}

function accessBadgeClass(val: AccessLevel | 'inherit'): string {
  const effective = val === 'inherit' ? otherAccess.value : val;
  if (effective === 'rw') return 'bg-emerald-50 text-emerald-700';
  if (effective === 'ro') return 'bg-blue-50 text-blue-700';
  return 'bg-red-50 text-red-700';
}

function accessLabel(val: AccessLevel | 'inherit'): string {
  const map: Record<AccessLevel, string> = { rw: '可读写', ro: '只读', none: '禁止访问' };
  if (val === 'inherit') return `${map[otherAccess.value]}（默认）`;
  return map[val];
}

async function handleSaveAcl() {
  saving.value = true;
  errorMsg.value = '';
  try {
    const usersPayload = rows.value
      .filter((r) => !r.isOwner || r.selection !== r.originalSelection)
      .filter((r) => r.selection !== r.originalSelection || r.selection !== 'inherit')
      .map((r) => ({ name: r.name, access: r.selection }));

    await api.saveFileAcl({
      path: props.targetPath,
      recursive: props.isDirectory ? recursive.value : false,
      otherAccess: otherAccess.value,
      users: usersPayload,
    });
    emit('saved', `已更新 ${props.targetPath.split('/').pop() || props.targetPath} 的访问权限`);
    emit('close');
  } catch (err) {
    errorMsg.value = err instanceof Error ? err.message : '保存权限失败';
  } finally {
    saving.value = false;
  }
}

async function handleApplyChmod() {
  saving.value = true;
  errorMsg.value = '';
  try {
    await api.chmodFile(props.targetPath, chmodMode.value, chmodRecursive.value);
    emit('saved', `已应用基础权限 ${chmodMode.value}`);
    emit('close');
  } catch (err) {
    errorMsg.value = err instanceof Error ? err.message : '修改基础权限失败';
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <div
    v-if="open"
    class="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
    @click.self="emit('close')"
  >
    <div class="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-lg flex flex-col max-h-[85vh]">
      <!-- Header -->
      <div class="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
        <div class="flex items-center gap-2 min-w-0">
          <Shield class="w-4 h-4 text-blue-600 shrink-0" />
          <h3 class="text-base font-semibold text-slate-800 truncate">访问权限管理</h3>
        </div>
        <button type="button" class="text-slate-400 hover:text-slate-600" @click="emit('close')">
          <X class="w-5 h-5" />
        </button>
      </div>

      <!-- Body -->
      <div class="p-6 overflow-y-auto space-y-5">
        <div class="text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 flex flex-wrap justify-between gap-2">
          <span class="font-mono text-slate-700 break-all">{{ targetPath }}</span>
          <span v-if="aclData">属主：<strong class="text-slate-700">{{ aclData.owner }}</strong></span>
        </div>

        <div
          v-if="errorMsg"
          class="bg-red-50 border border-red-200 text-red-700 rounded-lg px-3 py-2 text-xs flex items-start gap-2"
        >
          <AlertTriangle class="w-4 h-4 shrink-0 mt-0.5 text-red-500" />
          <span>{{ errorMsg }}</span>
        </div>

        <div v-if="loading" class="text-center py-6 text-sm text-slate-400">正在读取目录实际权限...</div>

        <template v-else-if="aclData">
          <!-- User ACL List -->
          <div class="space-y-2.5">
            <div class="text-sm font-medium text-slate-700">各用户实际权限（Linux ACL）</div>
            <div class="border border-slate-200 rounded-xl divide-y divide-slate-100 overflow-hidden">
              <div
                v-for="row in rows"
                :key="row.name"
                class="px-3.5 py-2.5 flex items-center justify-between gap-3 bg-white"
              >
                <div class="min-w-0">
                  <div class="flex items-center gap-2 flex-wrap">
                    <span class="text-sm font-medium text-slate-800">{{ row.name }}</span>
                    <span
                      v-if="row.isOwner"
                      class="px-1.5 py-0.5 text-[10px] rounded bg-slate-100 text-slate-600"
                    >
                      属主
                    </span>
                    <span
                      v-for="vu in row.virtualUsers"
                      :key="vu"
                      class="px-1.5 py-0.5 text-[10px] rounded bg-blue-50 text-blue-700"
                    >
                      FTP: {{ vu }}
                    </span>
                  </div>
                  <div class="mt-0.5 flex items-center gap-2">
                    <span
                      class="inline-block px-1.5 py-0.5 text-[11px] rounded"
                      :class="accessBadgeClass(row.selection)"
                    >
                      {{ accessLabel(row.selection) }}
                    </span>
                    <span v-if="row.hasDefault" class="text-[11px] text-slate-400">新文件自动继承</span>
                  </div>
                </div>

                <select
                  v-model="row.selection"
                  class="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                >
                  <option value="rw">可读写</option>
                  <option value="ro">只读</option>
                  <option value="none">禁止访问</option>
                  <option v-if="!row.isOwner" value="inherit">跟随默认</option>
                </select>
              </div>
            </div>

            <!-- Add new user grant -->
            <div class="flex items-center gap-2 pt-1">
              <input
                v-model="newUserName"
                type="text"
                placeholder="输入其他系统/FTP 用户名（如 ftp-fxj）"
                class="flex-1 px-3 py-1.5 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                @keyup.enter="addUserRow"
              />
              <select
                v-model="newUserAccess"
                class="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="rw">可读写</option>
                <option value="ro">只读</option>
                <option value="none">禁止访问</option>
              </select>
              <button
                type="button"
                class="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
                @click="addUserRow"
              >
                <Plus class="w-3.5 h-3.5" />
                <span>添加</span>
              </button>
            </div>
          </div>

          <!-- Other users default -->
          <div class="flex items-center justify-between pt-2 border-t border-slate-100">
            <div>
              <div class="text-sm font-medium text-slate-700">其他未指定用户默认权限</div>
              <div class="text-xs text-slate-400">未单独授权的用户将按此规则访问</div>
            </div>
            <select
              v-model="otherAccess"
              class="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
            >
              <option value="ro">只读（推荐）</option>
              <option value="rw">可读写</option>
              <option value="none">禁止访问</option>
            </select>
          </div>

          <!-- Recursive checkbox for directories -->
          <label
            v-if="isDirectory"
            class="flex items-start gap-2 text-xs text-slate-700 bg-blue-50/60 border border-blue-100 rounded-lg p-3 cursor-pointer"
          >
            <input v-model="recursive" type="checkbox" class="mt-0.5 w-4 h-4 accent-blue-600" />
            <span>同时应用到所有子目录与文件（递归），并自动设置默认继承，确保新上传文件保持一致权限</span>
          </label>
        </template>

        <!-- Collapsible traditional chmod fallback -->
        <div class="pt-3 border-t border-slate-100">
          <button
            type="button"
            class="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-800"
            @click="showChmod = !showChmod"
          >
            <ChevronDown v-if="showChmod" class="w-3.5 h-3.5" />
            <ChevronRight v-else class="w-3.5 h-3.5" />
            <span>高级：传统八进制权限修复 (chmod)</span>
          </button>

          <div v-if="showChmod" class="mt-3 p-3.5 bg-slate-50 border border-slate-200 rounded-lg space-y-3">
            <div class="flex gap-2">
              <button
                type="button"
                class="flex-1 py-1 text-xs border rounded bg-white hover:bg-slate-100"
                :class="chmodMode === '775' ? 'border-blue-500 text-blue-700' : 'border-slate-200'"
                @click="chmodMode = '775'"
              >
                775
              </button>
              <button
                type="button"
                class="flex-1 py-1 text-xs border rounded bg-white hover:bg-slate-100"
                :class="chmodMode === '664' ? 'border-blue-500 text-blue-700' : 'border-slate-200'"
                @click="chmodMode = '664'"
              >
                664
              </button>
              <button
                type="button"
                class="flex-1 py-1 text-xs border rounded bg-white hover:bg-slate-100"
                :class="chmodMode === '755' ? 'border-blue-500 text-blue-700' : 'border-slate-200'"
                @click="chmodMode = '755'"
              >
                755
              </button>
              <input
                v-model="chmodMode"
                type="text"
                maxlength="4"
                class="w-20 px-2 py-1 text-xs font-mono border border-slate-300 rounded bg-white text-center"
              />
            </div>
            <div class="flex items-center justify-between">
              <label v-if="isDirectory" class="inline-flex items-center gap-1.5 text-xs text-slate-600">
                <input v-model="chmodRecursive" type="checkbox" class="accent-blue-600" />
                <span>递归应用</span>
              </label>
              <span v-else />
              <button
                type="button"
                :disabled="saving"
                class="px-3 py-1 text-xs font-medium text-white bg-slate-700 hover:bg-slate-800 rounded"
                @click="handleApplyChmod"
              >
                应用 chmod
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- Footer -->
      <div class="px-6 py-3.5 border-t border-slate-100 bg-slate-50/70 rounded-b-2xl flex justify-end gap-2">
        <button
          type="button"
          class="px-4 py-2 text-sm text-slate-600 hover:bg-slate-200/60 rounded-lg"
          @click="emit('close')"
        >
          取消
        </button>
        <button
          type="button"
          :disabled="saving || loading || !aclData"
          class="px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-lg"
          @click="handleSaveAcl"
        >
          {{ saving ? '保存中...' : '保存权限' }}
        </button>
      </div>
    </div>
  </div>
</template>
