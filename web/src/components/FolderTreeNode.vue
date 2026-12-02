<script setup lang="ts">
import {
  ChevronDown,
  ChevronRight,
  Folder,
  FolderOpen,
  FolderPlus,
  Loader2,
  Shield,
} from 'lucide-vue-next';
import { onMounted, ref, watch } from 'vue';
import { api } from '../api/client';

defineOptions({ name: 'FolderTreeNode' });

const props = defineProps<{
  name: string;
  path: string;
  selectedPath: string;
  disabledPaths?: string[];
  depth?: number;
  defaultExpanded?: boolean;
  showActions?: boolean;
}>();

const emit = defineEmits<{
  (e: 'select', path: string): void;
  (e: 'permissions', path: string): void;
  (e: 'mkdir', path: string): void;
}>();

const expanded = ref(false);
const loading = ref(false);
const loaded = ref(false);
const children = ref<Array<{ name: string; path: string }>>([]);

function isDisabled(targetPath: string): boolean {
  if (!props.disabledPaths?.length) return false;
  return props.disabledPaths.some(
    (src) => targetPath === src || targetPath.startsWith(`${src}/`)
  );
}

async function fetchChildren() {
  loading.value = true;
  try {
    const res = await api.listDirs(props.path);
    children.value = res.dirs;
    loaded.value = true;
  } catch {
    children.value = [];
  } finally {
    loading.value = false;
  }
}

async function expandNode() {
  if (!expanded.value) {
    expanded.value = true;
  }
  if (!loaded.value && !loading.value) {
    await fetchChildren();
  }
}

async function toggleExpand() {
  if (expanded.value) {
    expanded.value = false;
    return;
  }
  await expandNode();
}

function handleSelect() {
  if (isDisabled(props.path)) return;
  emit('select', props.path);
}

onMounted(() => {
  if (
    props.defaultExpanded ||
    (props.selectedPath && props.selectedPath.startsWith(`${props.path === '/' ? '' : props.path}/`))
  ) {
    expandNode();
  }
});

watch(
  () => props.selectedPath,
  (nextPath) => {
    if (
      nextPath &&
      nextPath.startsWith(`${props.path === '/' ? '' : props.path}/`) &&
      !expanded.value
    ) {
      expandNode();
    }
  }
);
</script>

<template>
  <div>
    <div
      class="group flex items-center gap-1.5 py-1.5 px-2 rounded-lg text-sm transition-colors select-none"
      :style="{ paddingLeft: `${(depth || 0) * 14 + 6}px` }"
      :class="[
        isDisabled(path)
          ? 'opacity-40 cursor-not-allowed'
          : selectedPath === path
            ? 'bg-blue-50 text-blue-700 font-medium cursor-pointer'
            : 'text-slate-700 hover:bg-slate-200/60 cursor-pointer',
      ]"
      @click="handleSelect"
    >
      <button
        type="button"
        class="p-0.5 text-slate-400 hover:text-slate-700 rounded shrink-0"
        @click.stop="toggleExpand"
      >
        <Loader2 v-if="loading" class="w-3.5 h-3.5 animate-spin" />
        <ChevronDown v-else-if="expanded" class="w-3.5 h-3.5" />
        <ChevronRight v-else class="w-3.5 h-3.5" />
      </button>

      <FolderOpen
        v-if="expanded"
        class="w-4 h-4 shrink-0"
        :class="selectedPath === path ? 'text-blue-600' : 'text-amber-500'"
      />
      <Folder
        v-else
        class="w-4 h-4 shrink-0"
        :class="selectedPath === path ? 'text-blue-600' : 'text-amber-500'"
      />

      <span class="truncate flex-1" :title="path">{{ name }}</span>

      <!-- Quick per-folder actions on hover -->
      <div
        v-if="showActions"
        class="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity shrink-0"
      >
        <button
          type="button"
          class="p-1 text-slate-400 hover:text-blue-600 hover:bg-white rounded"
          title="在此目录新建子文件夹"
          @click.stop="emit('mkdir', path)"
        >
          <FolderPlus class="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          class="p-1 text-slate-400 hover:text-blue-600 hover:bg-white rounded"
          title="设置此目录访问权限"
          @click.stop="emit('permissions', path)"
        >
          <Shield class="w-3.5 h-3.5" />
        </button>
      </div>
    </div>

    <div v-if="expanded && loaded">
      <FolderTreeNode
        v-for="child in children"
        :key="child.path"
        :name="child.name"
        :path="child.path"
        :selected-path="selectedPath"
        :disabled-paths="disabledPaths"
        :depth="(depth || 0) + 1"
        :show-actions="showActions"
        @select="emit('select', $event)"
        @permissions="emit('permissions', $event)"
        @mkdir="emit('mkdir', $event)"
      />
      <div
        v-if="children.length === 0"
        class="text-xs text-slate-400 py-1"
        :style="{ paddingLeft: `${((depth || 0) + 1) * 14 + 26}px` }"
      >
        （无子文件夹）
      </div>
    </div>
  </div>
</template>
