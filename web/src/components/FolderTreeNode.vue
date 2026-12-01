<script setup lang="ts">
import { ChevronDown, ChevronRight, Folder, FolderOpen, Loader2 } from 'lucide-vue-next';
import { ref } from 'vue';
import { api } from '../api/client';

defineOptions({ name: 'FolderTreeNode' });

const props = defineProps<{
  name: string;
  path: string;
  selectedPath: string;
  disabledPaths: string[];
  depth?: number;
}>();

const emit = defineEmits<{
  (e: 'select', path: string): void;
}>();

const expanded = ref(false);
const loading = ref(false);
const loaded = ref(false);
const children = ref<Array<{ name: string; path: string }>>([]);

function isDisabled(targetPath: string): boolean {
  return props.disabledPaths.some(
    (src) => targetPath === src || targetPath.startsWith(`${src}/`)
  );
}

async function toggleExpand() {
  if (expanded.value) {
    expanded.value = false;
    return;
  }
  expanded.value = true;
  if (!loaded.value) {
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
}

function handleSelect() {
  if (isDisabled(props.path)) return;
  emit('select', props.path);
}
</script>

<template>
  <div>
    <div
      class="flex items-center gap-1.5 py-1.5 px-2 rounded-lg text-sm transition-colors select-none"
      :style="{ paddingLeft: `${(depth || 0) * 16 + 8}px` }"
      :class="[
        isDisabled(path)
          ? 'opacity-40 cursor-not-allowed'
          : selectedPath === path
            ? 'bg-blue-50 text-blue-700 font-medium cursor-pointer'
            : 'text-slate-700 hover:bg-slate-100 cursor-pointer',
      ]"
      @click="handleSelect"
    >
      <button
        type="button"
        class="p-0.5 text-slate-400 hover:text-slate-700 rounded"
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

      <span class="truncate">{{ name }}</span>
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
        @select="emit('select', $event)"
      />
      <div
        v-if="children.length === 0"
        class="text-xs text-slate-400 py-1"
        :style="{ paddingLeft: `${((depth || 0) + 1) * 16 + 28}px` }"
      >
        （无子文件夹）
      </div>
    </div>
  </div>
</template>
