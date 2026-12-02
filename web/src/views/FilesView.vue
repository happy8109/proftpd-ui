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
  FolderTree,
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
import PermissionsModal from '../components/PermissionsModal.vue';

const router = useRouter();
const loading = ref(true);
const notConfigured = ref(false);
const currentPath = ref('');
const parentPath = ref<string | null>(null);
const allowedRoots = ref<string[]>([]);
const entries = ref<FileEntry[]>([]);
const searchQuery = ref('');
const selectedPaths = ref<string[]>([]);
const treeVersion = ref(0);

const feedback = ref<{ type: 'ok' | 'err'; text: string } | null>(null);
let feedbackTimer: ReturnType<typeof setTimeout> | null = null;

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

// Permissions modal state (ACL + chmod)
const permOpen = ref(false);
const permTargetPath = ref('');
const permIsDirectory = ref(true);
const permInitialMode = ref('775');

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
  if (feedbackTimer) clearTimeout(feedbackTimer);
  feedback.value = { type: 'ok', text };
  feedbackTimer = setTimeout(() => {
    feedback.value = null;
  }, 4000);
}

function showErr(err: unknown, fallback = '操作失败') {
  if (feedbackTimer) clearTimeout(feedbackTimer);
  feedback.value = { type: 'err', text: err instanceof Error ? err.message : fallback };
}

function refreshTree() {
  treeVersion.value += 1;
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

async function handleMkdir(targetParent?: string) {
  const parent = targetParent || currentPath.value;
  const name = window.prompt(`在 ${parent} 下新建文件夹名称：`);
  if (!name?.trim()) return;
  try {
    await api.mkdir(parent, name.trim());
    showOk(`已创建文件夹 “${name.trim()}”`);
    refreshTree();
    await loadDir(currentPath.value);
  } catch (err) {
    showErr(err, '创建文件夹失败');
  }
}

async function handleTouch() {
  const name = window.prompt('请输入新文件名（例如 notes.txt）：');
  if (!name?.trim()) return;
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
  try {
    await api.renameFile(entry.path, newName.trim());
    showOk(`已重命名为 “${newName.trim()}”`);
    if (entry.type === 'directory') refreshTree();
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
  try {
    const res = await api.moveFiles(moveSources.value, moveTargetDir.value);
    moveModalOpen.value = false;
    showOk(`成功移动 ${res.moved.length} 个项目至 ${moveTargetDir.value}`);
    refreshTree();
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
  try {
    await api.deleteFiles(paths);
    showOk(`已删除 ${paths.length} 个项目`);
    refreshTree();
    await loadDir(currentPath.value);
  } catch (err) {
    showErr(err, '删除失败');
  }
}

async function openEditor(filePath: string) {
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

function openPermissions(entry: FileEntry) {
  permTargetPath.value = entry.path;
  permIsDirectory.value = entry.type === 'directory';
  permInitialMode.value = entry.mode || (entry.type === 'directory' ? '775' : '664');
  permOpen.value = true;
}

function openDirPermissions(dirPath: string) {
  if (!dirPath) return;
  permTargetPath.value = dirPath;
  permIsDirectory.value = true;
  permInitialMode.value = '775';
  permOpen.value = true;
}

function openCurrentDirPermissions() {
  openDirPermissions(currentPath.value);
}

async function onPermissionsSaved(msg: string) {
  showOk(msg);
  await loadDir(currentPath.value);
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

  <!-- Unified Single-Card File Explorer -->
  <section
    v-else
    class="bg-white rounded-xl border border-slate-200 overflow-hidden flex flex-col lg:flex-row min-h-[540px]"
  >
    <!-- Left Pane: Integrated Directory Tree -->
    <div class="w-full lg:w-64 shrink-0 border-b lg:border-b-0 lg:border-r border-slate-200 bg-slate-50/40 flex flex-col">
      <div class="px-3.5 py-3 border-b border-slate-200/80 flex items-center justify-between">
        <div class="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
          <FolderTree class="w-3.5 h-3.5 text-blue-600" />
          <span>目录结构</span>
        </div>
        <button
          type="button"
          class="p-1 text-slate-400 hover:text-slate-700 rounded hover:bg-slate-200/60"
          title="刷新目录树"
          @click="refreshTree"
        >
          <RefreshCw class="w-3.5 h-3.5" />
        </button>
      </div>

      <div class="p-2 flex-1 max-h-[calc(100vh-12rem)] overflow-y-auto">
        <div v-if="allowedRoots.length === 0" class="text-xs text-slate-400 py-4 text-center">
          加载目录树中...
        </div>
        <FolderTreeNode
          v-for="root in allowedRoots"
          :key="`${root}-${treeVersion}`"
          :name="root"
          :path="root"
          :selected-path="currentPath"
          :default-expanded="true"
          :show-actions="true"
          @select="loadDir($event)"
          @permissions="openDirPermissions($event)"
          @mkdir="handleMkdir($event)"
        />
      </div>
    </div>

    <!-- Right Pane: Path Bar + Toolbar + File List (Zero Layout Shift) -->
    <div class="flex-1 min-w-0 flex flex-col">
      <!-- Integrated Path & Actions Header -->
      <div class="px-4 py-3 border-b border-slate-200 space-y-2.5 bg-slate-50/40">
        <!-- Row 1: Path Navigation -->
        <div class="flex items-center gap-2 min-w-0">
          <button
            type="button"
            :disabled="!parentPath"
            class="p-1.5 rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 disabled:opacity-35 shrink-0"
            title="返回上一级"
            @click="parentPath && loadDir(parentPath)"
          >
            <ArrowUp class="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            class="p-1.5 rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 shrink-0"
            title="刷新当前目录"
            @click="loadDir(currentPath)"
          >
            <RefreshCw class="w-3.5 h-3.5" :class="{ 'animate-spin': loading }" />
          </button>

          <!-- Current Path Breadcrumb Box -->
          <div class="flex-1 min-w-0 flex items-center bg-white border border-slate-200 rounded-lg px-2.5 py-1 overflow-x-auto">
            <span class="text-xs text-slate-400 mr-1.5 shrink-0">当前路径：</span>
            <nav class="flex items-center whitespace-nowrap text-xs font-mono">
              <template v-for="(crumb, idx) in breadcrumbs" :key="crumb.path">
                <span v-if="idx > 0" class="text-slate-300 mx-1">/</span>
                <button
                  type="button"
                  class="px-1 py-0.5 rounded hover:bg-slate-100"
                  :class="idx === breadcrumbs.length - 1 ? 'font-semibold text-blue-700' : 'text-slate-600'"
                  @click="loadDir(crumb.path)"
                >
                  {{ crumb.label }}
                </button>
              </template>
            </nav>
          </div>
        </div>

        <!-- Row 2: Fixed-height Search & Actions (seamlessly switches to Batch Actions without layout shift) -->
        <div class="flex flex-wrap items-center justify-between gap-2 min-h-[30px]">
          <template v-if="selectedPaths.length > 0">
            <div class="flex items-center gap-2.5">
              <span class="inline-flex items-center px-2.5 py-1 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-lg">
                已选择 {{ selectedPaths.length }} 项
              </span>
              <button
                type="button"
                class="text-xs text-slate-500 hover:text-slate-800"
                @click="selectedPaths = []"
              >
                取消选择
              </button>
            </div>

            <div class="flex items-center gap-1.5">
              <button
                type="button"
                class="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors"
                @click="openMoveModal(selectedPaths)"
              >
                <FolderInput class="w-3.5 h-3.5" />
                <span>移动到...</span>
              </button>
              <button
                type="button"
                class="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-red-600 bg-white border border-red-200 hover:bg-red-50 rounded-lg transition-colors"
                @click="handleDelete(selectedPaths)"
              >
                <Trash2 class="w-3.5 h-3.5" />
                <span>批量删除</span>
              </button>
            </div>
          </template>

          <template v-else>
            <div class="relative">
              <Search class="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                v-model="searchQuery"
                type="text"
                placeholder="筛选当前目录..."
                class="pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg w-44 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            <div class="flex items-center gap-1.5 flex-wrap">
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
                class="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg"
                @click="handleMkdir()"
              >
                <FolderPlus class="w-3.5 h-3.5" />
                <span>新建文件夹</span>
              </button>

              <button
                type="button"
                class="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg"
                @click="handleTouch"
              >
                <FilePlus class="w-3.5 h-3.5" />
                <span>新建文件</span>
              </button>

              <button
                type="button"
                class="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg"
                title="查看或修改当前目录的访问权限"
                @click="openCurrentDirPermissions"
              >
                <Shield class="w-3.5 h-3.5 text-blue-600" />
                <span>目录权限</span>
              </button>
            </div>
          </template>
        </div>
      </div>

      <!-- File List Table -->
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
              <th class="py-2.5 px-3 font-medium w-24">大小</th>
              <th class="py-2.5 px-3 font-medium w-40">修改时间</th>
              <th class="py-2.5 pr-4 pl-3 font-medium text-right w-52">操作</th>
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
                    class="p-1.5 text-slate-500 hover:text-blue-600 hover:bg-blue-50 rounded"
                    title="访问权限（ACL / chmod）"
                    @click="openPermissions(entry)"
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
    </div>

    <!-- Floating Top-Right Feedback Toast (Zero Layout Shift!) -->
    <div
      v-if="feedback"
      class="fixed top-5 right-6 z-50 max-w-md rounded-xl px-4 py-3 text-sm border shadow-lg flex items-center gap-2.5"
      :class="
        feedback.type === 'ok'
          ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
          : 'bg-red-50 border-red-200 text-red-700'
      "
    >
      <CheckCircle2 v-if="feedback.type === 'ok'" class="w-4 h-4 text-emerald-600 shrink-0" />
      <AlertTriangle v-else class="w-4 h-4 text-red-500 shrink-0" />
      <span class="flex-1">{{ feedback.text }}</span>
      <button type="button" class="opacity-60 hover:opacity-100 shrink-0" @click="feedback = null">
        <X class="w-4 h-4" />
      </button>
    </div>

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
            :key="`${root}-move-${treeVersion}`"
            :name="root"
            :path="root"
            :selected-path="moveTargetDir"
            :disabled-paths="moveSources"
            :default-expanded="true"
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

    <!-- Unified ACL + chmod Permissions Modal -->
    <PermissionsModal
      :open="permOpen"
      :target-path="permTargetPath"
      :is-directory="permIsDirectory"
      :initial-mode="permInitialMode"
      @close="permOpen = false"
      @saved="onPermissionsSaved"
    />
  </section>
</template>
