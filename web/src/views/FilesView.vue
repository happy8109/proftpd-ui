<script setup lang="ts">
import {
  AlertTriangle,
  ArrowUp,
  CheckCircle2,
  Download,
  File as FileIcon,
  FileEdit,
  FilePlus,
  Folder,
  FolderInput,
  FolderPlus,
  Pencil,
  RefreshCw,
  Search,
  Settings,
  Shield,
  Trash2,
  Upload,
  X,
} from 'lucide-vue-next';
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { api, type FileEntry } from '../api/client';
import FolderTreeNode from '../components/FolderTreeNode.vue';

const router = useRouter();
const loading = ref(true);
const notConfigured = ref(false);
const currentPath = ref('');
const parentPath = ref<string | null>(null);
const allowedRoots = ref<string[]>([]);
const entries = ref<FileEntry[]>([]);
const searchQuery = ref('');
const selectedPaths = ref<string[]>([]);

const feedback = ref<{ type: 'ok' | 'err'; text: string } | null>(null);

// Upload state
const fileInputRef = ref<HTMLInputElement | null>(null);
const uploading = ref(false);
const uploadProgress = ref(0);

// Move modal state
const moveModalOpen = ref(false);
const moveSources = ref<string[]>([]);
const moveTargetDir = ref('');
const moving = ref(false);

// Text editor modal state
const editorOpen = ref(false);
const editorPath = ref('');
const editorContent = ref('');
const editorSaving = ref(false);

// Chmod modal state
const chmodOpen = ref(false);
const chmodTarget = ref<FileEntry | null>(null);
const chmodMode = ref('775');
const chmodRecursive = ref(false);
const chmodSaving = ref(false);

const filteredEntries = computed(() => {
  const q = searchQuery.value.trim().toLowerCase();
  if (!q) return entries.value;
  return entries.value.filter((e) => e.name.toLowerCase().includes(q));
});

const allSelected = computed(
  () =>
    filteredEntries.value.length > 0 &&
    filteredEntries.value.every((e) => selectedPaths.value.includes(e.path))
);

const breadcrumbs = computed(() => {
  if (!currentPath.value) return [];
  const activeRoot =
    allowedRoots.value.find(
      (r) => currentPath.value === r || currentPath.value.startsWith(`${r === '/' ? '' : r}/`)
    ) || '/';

  if (activeRoot === currentPath.value) {
    return [{ label: activeRoot, path: activeRoot }];
  }

  const relative = currentPath.value.slice(activeRoot === '/' ? 1 : activeRoot.length + 1);
  const parts = relative.split('/').filter(Boolean);
  const crumbs = [{ label: activeRoot, path: activeRoot }];
  let acc = activeRoot === '/' ? '' : activeRoot;
  for (const part of parts) {
    acc = `${acc}/${part}`;
    crumbs.push({ label: part, path: acc });
  }
  return crumbs;
});

function showOk(text: string) {
  feedback.value = { type: 'ok', text };
}

function showErr(err: unknown, fallback = '操作失败') {
  feedback.value = { type: 'err', text: err instanceof Error ? err.message : fallback };
}

async function loadDir(targetPath?: string) {
  loading.value = true;
  notConfigured.value = false;
  selectedPaths.value = [];
  try {
    const res = await api.listFiles(targetPath);
    currentPath.value = res.path;
    parentPath.value = res.parentPath;
    allowedRoots.value = res.allowedRoots;
    entries.value = res.entries;
  } catch (err) {
    const msg = err instanceof Error ? err.message : '加载目录失败';
    if (msg.includes('尚未配置目标 FTP 服务器')) {
      notConfigured.value = true;
    } else {
      showErr(err);
    }
  } finally {
    loading.value = false;
  }
}

onMounted(() => loadDir());

function toggleSelectAll() {
  if (allSelected.value) {
    selectedPaths.value = [];
  } else {
    selectedPaths.value = filteredEntries.value.map((e) => e.path);
  }
}

function toggleSelect(targetPath: string) {
  const idx = selectedPaths.value.indexOf(targetPath);
  if (idx >= 0) selectedPaths.value.splice(idx, 1);
  else selectedPaths.value.push(targetPath);
}

function isLikelyTextFile(name: string): boolean {
  const ext = name.split('.').pop()?.toLowerCase() || '';
  return [
    'txt', 'md', 'json', 'yml', 'yaml', 'xml', 'csv', 'ini', 'conf', 'cfg', 'log',
    'html', 'css', 'js', 'ts', 'sh', 'py', 'sql', 'env',
  ].includes(ext);
}

function formatSize(bytes: number, type: FileEntry['type']): string {
  if (type === 'directory') return '-';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatTime(ms: number): string {
  return new Date(ms).toLocaleString('zh-CN', { hour12: false });
}

async function handleEntryClick(entry: FileEntry) {
  if (entry.type === 'directory') {
    await loadDir(entry.path);
  } else if (isLikelyTextFile(entry.name) && entry.size <= 2 * 1024 * 1024) {
    await openEditor(entry.path);
  }
}

async function handleMkdir() {
  const name = window.prompt('请输入新文件夹名称：');
  if (!name?.trim()) return;
  feedback.value = null;
  try {
    await api.mkdir(currentPath.value, name.trim());
    showOk(`已创建文件夹 “${name.trim()}”`);
    await loadDir(currentPath.value);
  } catch (err) {
    showErr(err, '创建文件夹失败');
  }
}

async function handleTouch() {
  const name = window.prompt('请输入新文件名（例如 notes.txt）：');
  if (!name?.trim()) return;
  feedback.value = null;
  try {
    const res = await api.touchFile(currentPath.value, name.trim());
    showOk(`已创建文件 “${name.trim()}”`);
    await loadDir(currentPath.value);
    await openEditor(res.path);
  } catch (err) {
    showErr(err, '创建文件失败');
  }
}

function triggerUpload() {
  fileInputRef.value?.click();
}

async function handleUploadChange(event: Event) {
  const input = event.target as HTMLInputElement;
  if (!input.files || input.files.length === 0) return;
  uploading.value = true;
  uploadProgress.value = 0;
  feedback.value = null;
  try {
    const res = await api.uploadFiles(currentPath.value, input.files, (pct) => {
      uploadProgress.value = pct;
    });
    showOk(`成功上传 ${res.uploaded.length} 个文件`);
    await loadDir(currentPath.value);
  } catch (err) {
    showErr(err, '上传失败');
  } finally {
    uploading.value = false;
    input.value = '';
  }
}

function downloadFile(filePath: string) {
  window.location.href = `/api/files/download?path=${encodeURIComponent(filePath)}`;
}

async function handleRename(entry: FileEntry) {
  const newName = window.prompt('请输入新名称：', entry.name);
  if (!newName?.trim() || newName.trim() === entry.name) return;
  feedback.value = null;
  try {
    await api.renameFile(entry.path, newName.trim());
    showOk(`已重命名为 “${newName.trim()}”`);
    await loadDir(currentPath.value);
  } catch (err) {
    showErr(err, '重命名失败');
  }
}

function openMoveModal(sources: string[]) {
  if (sources.length === 0) return;
  moveSources.value = [...sources];
  moveTargetDir.value = allowedRoots.value[0] || currentPath.value;
  moveModalOpen.value = true;
}

async function confirmMove() {
  if (!moveTargetDir.value) return;
  moving.value = true;
  feedback.value = null;
  try {
    const res = await api.moveFiles(moveSources.value, moveTargetDir.value);
    moveModalOpen.value = false;
    showOk(`成功移动 ${res.moved.length} 个项目至 ${moveTargetDir.value}`);
    await loadDir(currentPath.value);
  } catch (err) {
    showErr(err, '移动失败');
  } finally {
    moving.value = false;
  }
}

async function handleDelete(paths: string[]) {
  if (paths.length === 0) return;
  const label =
    paths.length === 1
      ? `“${paths[0].split('/').pop()}”`
      : `选中的 ${paths.length} 个项目`;
  if (!window.confirm(`确认永久删除 ${label} 吗？目录及其下所有文件将被一并删除，且无法恢复。`)) {
    return;
  }
  feedback.value = null;
  try {
    await api.deleteFiles(paths);
    showOk(`已删除 ${paths.length} 个项目`);
    await loadDir(currentPath.value);
  } catch (err) {
    showErr(err, '删除失败');
  }
}

async function openEditor(filePath: string) {
  feedback.value = null;
  try {
    const res = await api.getFileContent(filePath);
    editorPath.value = res.path;
    editorContent.value = res.content;
    editorOpen.value = true;
  } catch (err) {
    showErr(err, '无法打开文件');
  }
}

async function saveEditor() {
  editorSaving.value = true;
  try {
    await api.saveFileContent(editorPath.value, editorContent.value);
    editorOpen.value = false;
    showOk(`已保存文件 ${editorPath.value.split('/').pop()}`);
    await loadDir(currentPath.value);
  } catch (err) {
    showErr(err, '保存文件失败');
  } finally {
    editorSaving.value = false;
  }
}

function openChmod(entry: FileEntry) {
  chmodTarget.value = entry;
  chmodMode.value = entry.mode || (entry.type === 'directory' ? '775' : '664');
  chmodRecursive.value = false;
  chmodOpen.value = true;
}

async function confirmChmod() {
  if (!chmodTarget.value) return;
  chmodSaving.value = true;
  try {
    await api.chmodFile(chmodTarget.value.path, chmodMode.value, chmodRecursive.value);
    chmodOpen.value = false;
    showOk(`已更新 ${chmodTarget.value.name} 权限为 ${chmodMode.value}`);
    await loadDir(currentPath.value);
  } catch (err) {
    showErr(err, '修改权限失败');
  } finally {
    chmodSaving.value = false;
  }
}
</script>

<template>
  <!-- Not configured prompt -->
  <div
    v-if="notConfigured"
    class="bg-white rounded-xl border border-slate-200 p-10 text-center"
  >
    <p class="text-slate-700 font-medium">尚未配置目标 FTP 服务器</p>
    <p class="text-sm text-slate-500 mt-1">请先前往“系统设置”填写服务器连接信息后再管理文件。</p>
    <button
      type="button"
      class="mt-4 inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg"
      @click="router.push('/settings')"
    >
      <Settings class="w-4 h-4" />
      <span>前往系统设置</span>
    </button>
  </div>

  <div v-else class="space-y-4">
    <!-- Top Action Toolbar -->
    <section class="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <!-- Breadcrumbs & Navigation -->
        <div class="flex items-center gap-1.5 flex-wrap min-w-0">
          <select
            v-if="allowedRoots.length > 1"
            :value="breadcrumbs[0]?.path"
            class="px-2 py-1 text-xs font-mono border border-slate-300 rounded-lg bg-slate-50 mr-1"
            @change="loadDir(($event.target as HTMLSelectElement).value)"
          >
            <option v-for="root in allowedRoots" :key="root" :value="root">{{ root }}</option>
          </select>

          <button
            type="button"
            :disabled="!parentPath"
            class="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 disabled:opacity-35"
            title="返回上一级"
            @click="parentPath && loadDir(parentPath)"
          >
            <ArrowUp class="w-4 h-4" />
          </button>

          <button
            type="button"
            class="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100"
            title="刷新"
            @click="loadDir(currentPath)"
          >
            <RefreshCw class="w-4 h-4" :class="{ 'animate-spin': loading }" />
          </button>

          <nav class="flex items-center flex-wrap text-sm ml-1">
            <template v-for="(crumb, idx) in breadcrumbs" :key="crumb.path">
              <span v-if="idx > 0" class="text-slate-300 mx-1">/</span>
              <button
                type="button"
                class="px-1.5 py-0.5 rounded hover:bg-slate-100 font-mono text-xs sm:text-sm"
                :class="idx === breadcrumbs.length - 1 ? 'font-semibold text-slate-800' : 'text-slate-500'"
                @click="loadDir(crumb.path)"
              >
                {{ crumb.label }}
              </button>
            </template>
          </nav>
        </div>

        <!-- Primary Actions -->
        <div class="flex items-center gap-2 flex-wrap">
          <div class="relative">
            <Search class="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              v-model="searchQuery"
              type="text"
              placeholder="筛选当前目录..."
              class="pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg w-36 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          <input
            ref="fileInputRef"
            type="file"
            multiple
            class="hidden"
            @change="handleUploadChange"
          />

          <button
            type="button"
            :disabled="uploading"
            class="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-lg"
            @click="triggerUpload"
          >
            <Upload class="w-3.5 h-3.5" />
            <span>{{ uploading ? `上传中 ${uploadProgress}%` : '上传文件' }}</span>
          </button>

          <button
            type="button"
            class="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
            @click="handleMkdir"
          >
            <FolderPlus class="w-3.5 h-3.5" />
            <span>新建文件夹</span>
          </button>

          <button
            type="button"
            class="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
            @click="handleTouch"
          >
            <FilePlus class="w-3.5 h-3.5" />
            <span>新建文件</span>
          </button>
        </div>
      </div>

      <!-- Batch Selection Action Bar -->
      <div
        v-if="selectedPaths.length > 0"
        class="flex items-center justify-between bg-blue-50 border border-blue-200 rounded-lg px-3.5 py-2 text-sm"
      >
        <span class="text-blue-800 font-medium">已选择 {{ selectedPaths.length }} 个项目</span>
        <div class="flex items-center gap-2">
          <button
            type="button"
            class="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-md"
            @click="openMoveModal(selectedPaths)"
          >
            <FolderInput class="w-3.5 h-3.5" />
            <span>移动到...</span>
          </button>
          <button
            type="button"
            class="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium text-red-700 bg-white border border-red-200 hover:bg-red-50 rounded-md"
            @click="handleDelete(selectedPaths)"
          >
            <Trash2 class="w-3.5 h-3.5" />
            <span>批量删除</span>
          </button>
          <button
            type="button"
            class="text-xs text-slate-500 hover:text-slate-700 px-2"
            @click="selectedPaths = []"
          >
            取消选择
          </button>
        </div>
      </div>
    </section>

    <!-- Feedback -->
    <div
      v-if="feedback"
      class="rounded-xl px-4 py-2.5 text-sm border flex items-center justify-between gap-2"
      :class="
        feedback.type === 'ok'
          ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
          : 'bg-red-50 border-red-200 text-red-700'
      "
    >
      <div class="flex items-center gap-2">
        <CheckCircle2 v-if="feedback.type === 'ok'" class="w-4 h-4 text-emerald-600 shrink-0" />
        <AlertTriangle v-else class="w-4 h-4 text-red-500 shrink-0" />
        <span>{{ feedback.text }}</span>
      </div>
      <button type="button" class="opacity-60 hover:opacity-100" @click="feedback = null">
        <X class="w-4 h-4" />
      </button>
    </div>

    <!-- File List Table -->
    <section class="bg-white rounded-xl border border-slate-200 overflow-hidden">
      <div v-if="loading" class="p-10 text-center text-sm text-slate-400">正在读取目录...</div>
      <div v-else-if="filteredEntries.length === 0" class="p-10 text-center text-sm text-slate-400">
        {{ searchQuery ? '没有匹配的文件或目录' : '当前目录为空' }}
      </div>
      <div v-else class="overflow-x-auto">
        <table class="w-full text-sm">
          <thead class="bg-slate-50 border-b border-slate-200 text-left text-xs text-slate-500">
            <tr>
              <th class="py-2.5 pl-4 pr-2 w-9">
                <input
                  type="checkbox"
                  :checked="allSelected"
                  class="w-4 h-4 accent-blue-600 cursor-pointer"
                  @change="toggleSelectAll"
                />
              </th>
              <th class="py-2.5 px-3 font-medium">名称</th>
              <th class="py-2.5 px-3 font-medium w-28">大小</th>
              <th class="py-2.5 px-3 font-medium w-44">修改时间</th>
              <th class="py-2.5 pr-4 pl-3 font-medium text-right w-56">操作</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-100">
            <tr
              v-for="entry in filteredEntries"
              :key="entry.path"
              class="hover:bg-slate-50/80 transition-colors"
              :class="{ 'bg-blue-50/40': selectedPaths.includes(entry.path) }"
            >
              <td class="py-2.5 pl-4 pr-2">
                <input
                  type="checkbox"
                  :checked="selectedPaths.includes(entry.path)"
                  class="w-4 h-4 accent-blue-600 cursor-pointer"
                  @change="toggleSelect(entry.path)"
                />
              </td>
              <td class="py-2.5 px-3">
                <button
                  type="button"
                  class="inline-flex items-center gap-2.5 text-left group max-w-full"
                  @click="handleEntryClick(entry)"
                >
                  <Folder
                    v-if="entry.type === 'directory'"
                    class="w-4 h-4 text-amber-500 shrink-0"
                  />
                  <FileIcon v-else class="w-4 h-4 text-slate-400 shrink-0" />
                  <span
                    class="truncate"
                    :class="
                      entry.type === 'directory'
                        ? 'font-medium text-slate-800 group-hover:text-blue-600'
                        : 'text-slate-700 group-hover:text-blue-600'
                    "
                  >
                    {{ entry.name }}
                  </span>
                </button>
              </td>
              <td class="py-2.5 px-3 text-xs text-slate-500 whitespace-nowrap">
                {{ formatSize(entry.size, entry.type) }}
              </td>
              <td class="py-2.5 px-3 text-xs text-slate-500 whitespace-nowrap">
                {{ formatTime(entry.mtime) }}
              </td>
              <td class="py-2.5 pr-4 pl-3 text-right whitespace-nowrap">
                <div class="inline-flex items-center gap-1">
                  <button
                    type="button"
                    class="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-blue-600 hover:bg-blue-50 rounded"
                    title="移动到其他目录"
                    @click="openMoveModal([entry.path])"
                  >
                    <FolderInput class="w-3.5 h-3.5" />
                    <span>移动</span>
                  </button>

                  <button
                    v-if="entry.type === 'file'"
                    type="button"
                    class="p-1.5 text-slate-500 hover:text-blue-600 hover:bg-slate-100 rounded"
                    title="下载"
                    @click="downloadFile(entry.path)"
                  >
                    <Download class="w-3.5 h-3.5" />
                  </button>

                  <button
                    v-if="entry.type === 'file' && entry.size <= 2 * 1024 * 1024"
                    type="button"
                    class="p-1.5 text-slate-500 hover:text-blue-600 hover:bg-slate-100 rounded"
                    title="在线编辑"
                    @click="openEditor(entry.path)"
                  >
                    <FileEdit class="w-3.5 h-3.5" />
                  </button>

                  <button
                    type="button"
                    class="p-1.5 text-slate-500 hover:text-slate-800 hover:bg-slate-100 rounded"
                    title="重命名"
                    @click="handleRename(entry)"
                  >
                    <Pencil class="w-3.5 h-3.5" />
                  </button>

                  <button
                    type="button"
                    class="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded"
                    :title="`权限修复 (当前 ${entry.mode})`"
                    @click="openChmod(entry)"
                  >
                    <Shield class="w-3.5 h-3.5" />
                  </button>

                  <button
                    type="button"
                    class="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded"
                    title="删除"
                    @click="handleDelete([entry.path])"
                  >
                    <Trash2 class="w-3.5 h-3.5" />
                  </button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <!-- Move Target Folder Tree Modal -->
    <div
      v-if="moveModalOpen"
      class="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
      @click.self="moveModalOpen = false"
    >
      <div class="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-md flex flex-col max-h-[80vh]">
        <div class="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
          <div>
            <h3 class="text-base font-semibold text-slate-800">移动到目标文件夹</h3>
            <p class="text-xs text-slate-500 mt-0.5">
              共 {{ moveSources.length }} 个项目：
              {{ moveSources.slice(0, 2).map((p) => p.split('/').pop()).join('、') }}
              <span v-if="moveSources.length > 2">等</span>
            </p>
          </div>
          <button type="button" class="text-slate-400 hover:text-slate-600" @click="moveModalOpen = false">
            <X class="w-5 h-5" />
          </button>
        </div>

        <div class="p-4 overflow-y-auto flex-1 min-h-[220px]">
          <FolderTreeNode
            v-for="root in allowedRoots"
            :key="root"
            :name="root"
            :path="root"
            :selected-path="moveTargetDir"
            :disabled-paths="moveSources"
            @select="moveTargetDir = $event"
          />
        </div>

        <div class="px-6 py-4 border-t border-slate-100 bg-slate-50/70 rounded-b-2xl space-y-3">
          <div class="text-xs text-slate-600">
            目标目录：<span class="font-mono font-medium text-slate-800">{{ moveTargetDir || '请选择' }}</span>
          </div>
          <div class="flex justify-end gap-2">
            <button
              type="button"
              class="px-4 py-2 text-sm text-slate-600 hover:bg-slate-200/70 rounded-lg"
              @click="moveModalOpen = false"
            >
              取消
            </button>
            <button
              type="button"
              :disabled="moving || !moveTargetDir"
              class="px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-lg"
              @click="confirmMove"
            >
              {{ moving ? '移动中...' : '确认移动' }}
            </button>
          </div>
        </div>
      </div>
    </div>

    <!-- Online Text Editor Modal -->
    <div
      v-if="editorOpen"
      class="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
      @click.self="editorOpen = false"
    >
      <div class="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-3xl flex flex-col max-h-[85vh]">
        <div class="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
          <h3 class="text-sm font-mono font-semibold text-slate-800 truncate pr-4">{{ editorPath }}</h3>
          <button type="button" class="text-slate-400 hover:text-slate-600" @click="editorOpen = false">
            <X class="w-5 h-5" />
          </button>
        </div>
        <div class="p-4 flex-1 overflow-hidden">
          <textarea
            v-model="editorContent"
            rows="18"
            spellcheck="false"
            class="w-full h-full min-h-[340px] p-3 text-xs font-mono bg-slate-900 text-slate-100 rounded-lg border border-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500"
            @keydown.ctrl.s.prevent="saveEditor"
          />
        </div>
        <div class="px-6 py-3 border-t border-slate-100 flex items-center justify-between">
          <span class="text-xs text-slate-400">提示：支持 Ctrl+S 快捷保存</span>
          <div class="flex gap-2">
            <button
              type="button"
              class="px-4 py-1.5 text-sm text-slate-600 hover:bg-slate-100 rounded-lg"
              @click="editorOpen = false"
            >
              关闭
            </button>
            <button
              type="button"
              :disabled="editorSaving"
              class="px-4 py-1.5 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-lg"
              @click="saveEditor"
            >
              {{ editorSaving ? '保存中...' : '保存文件' }}
            </button>
          </div>
        </div>
      </div>
    </div>

    <!-- Lightweight Chmod Repair Modal -->
    <div
      v-if="chmodOpen && chmodTarget"
      class="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
      @click.self="chmodOpen = false"
    >
      <div class="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-sm p-6 space-y-4">
        <div class="flex items-center justify-between">
          <h3 class="text-base font-semibold text-slate-800">底层权限修复</h3>
          <button type="button" class="text-slate-400 hover:text-slate-600" @click="chmodOpen = false">
            <X class="w-5 h-5" />
          </button>
        </div>
        <div class="text-xs text-slate-500 font-mono truncate">{{ chmodTarget.path }}</div>

        <div class="flex gap-2">
          <button
            type="button"
            class="flex-1 py-1.5 text-xs border rounded-lg hover:bg-slate-50"
            :class="chmodMode === '775' ? 'border-blue-500 bg-blue-50 text-blue-700' : 'border-slate-200'"
            @click="chmodMode = '775'"
          >
            目录读写 (775)
          </button>
          <button
            type="button"
            class="flex-1 py-1.5 text-xs border rounded-lg hover:bg-slate-50"
            :class="chmodMode === '664' ? 'border-blue-500 bg-blue-50 text-blue-700' : 'border-slate-200'"
            @click="chmodMode = '664'"
          >
            文件读写 (664)
          </button>
          <button
            type="button"
            class="flex-1 py-1.5 text-xs border rounded-lg hover:bg-slate-50"
            :class="chmodMode === '755' ? 'border-blue-500 bg-blue-50 text-blue-700' : 'border-slate-200'"
            @click="chmodMode = '755'"
          >
            标准只读 (755)
          </button>
        </div>

        <div>
          <label class="block text-xs text-slate-600 mb-1">自定义八进制权限</label>
          <input
            v-model="chmodMode"
            type="text"
            maxlength="4"
            class="w-full px-3 py-1.5 text-sm font-mono border border-slate-300 rounded-lg"
          />
        </div>

        <label v-if="chmodTarget.type === 'directory'" class="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
          <input v-model="chmodRecursive" type="checkbox" class="w-4 h-4 accent-blue-600" />
          <span>同时应用到所有子目录与文件（递归）</span>
        </label>

        <div class="flex justify-end gap-2 pt-1">
          <button
            type="button"
            class="px-3.5 py-1.5 text-sm text-slate-600 hover:bg-slate-100 rounded-lg"
            @click="chmodOpen = false"
          >
            取消
          </button>
          <button
            type="button"
            :disabled="chmodSaving"
            class="px-4 py-1.5 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-lg"
            @click="confirmChmod"
          >
            {{ chmodSaving ? '应用中...' : '应用权限' }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
