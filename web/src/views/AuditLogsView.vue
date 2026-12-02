<script setup lang="ts">
import { RefreshCw, ScrollText, Trash2 } from 'lucide-vue-next';
import { onMounted, ref } from 'vue';
import { api, type AuditLogEntry } from '../api/client';

const loading = ref(true);
const clearing = ref(false);
const logs = ref<AuditLogEntry[]>([]);
const page = ref(1);
const pageSize = 15;
const total = ref(0);
const totalPages = ref(1);

async function loadLogs(targetPage = page.value) {
  loading.value = true;
  try {
    const res = await api.getAuditLogs(targetPage, pageSize);
    logs.value = res.logs;
    page.value = res.page;
    total.value = res.total;
    totalPages.value = res.totalPages;
  } finally {
    loading.value = false;
  }
}

async function handleClear() {
  if (!window.confirm('确认清空全部操作日志吗？此操作无法撤销。')) return;
  clearing.value = true;
  try {
    await api.clearAuditLogs();
    await loadLogs(1);
  } finally {
    clearing.value = false;
  }
}

function formatTime(iso: string) {
  return new Date(iso).toLocaleString('zh-CN', { hour12: false });
}

onMounted(() => loadLogs(1));
</script>

<template>
  <section class="bg-white rounded-xl border border-slate-200 overflow-hidden">
    <div class="px-6 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
      <div class="flex items-center gap-2">
        <ScrollText class="w-4 h-4 text-blue-600" />
        <h2 class="text-base font-semibold text-slate-800">操作日志</h2>
        <span class="text-xs text-slate-400">共 {{ total }} 条</span>
      </div>

      <div class="flex items-center gap-2">
        <button
          type="button"
          :disabled="loading"
          class="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-600 bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-50 rounded-lg transition-colors"
          @click="loadLogs(page)"
        >
          <RefreshCw class="w-3.5 h-3.5" :class="{ 'animate-spin': loading }" />
          <span>刷新</span>
        </button>
        <button
          type="button"
          :disabled="clearing || total === 0"
          class="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-600 bg-white border border-red-200 hover:bg-red-50 disabled:opacity-40 rounded-lg transition-colors"
          @click="handleClear"
        >
          <Trash2 class="w-3.5 h-3.5" />
          <span>{{ clearing ? '清空中...' : '清空日志' }}</span>
        </button>
      </div>
    </div>

    <div v-if="loading && logs.length === 0" class="py-12 text-center text-sm text-slate-400">
      正在加载操作日志...
    </div>
    <div v-else-if="logs.length === 0" class="py-12 text-center text-sm text-slate-400">
      暂无操作日志记录
    </div>
    <template v-else>
      <div class="overflow-x-auto">
        <table class="w-full text-sm">
          <thead class="bg-slate-50 border-b border-slate-200 text-left text-xs text-slate-500">
            <tr>
              <th class="py-2.5 px-6 font-medium">时间</th>
              <th class="py-2.5 pr-4 font-medium">操作人</th>
              <th class="py-2.5 pr-4 font-medium">来源 IP</th>
              <th class="py-2.5 pr-4 font-medium">动作</th>
              <th class="py-2.5 pr-4 font-medium">详情</th>
              <th class="py-2.5 px-6 font-medium text-right">结果</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-100">
            <tr v-for="(log, idx) in logs" :key="idx" class="hover:bg-slate-50/70">
              <td class="py-2.5 px-6 text-xs text-slate-500 whitespace-nowrap">
                {{ formatTime(log.timestamp) }}
              </td>
              <td class="py-2.5 pr-4 text-slate-700 whitespace-nowrap">{{ log.actor }}</td>
              <td class="py-2.5 pr-4 font-mono text-xs text-slate-500 whitespace-nowrap">
                {{ log.ip || '-' }}
              </td>
              <td class="py-2.5 pr-4 font-mono text-xs text-slate-600 whitespace-nowrap">
                {{ log.action }}
              </td>
              <td class="py-2.5 pr-4 text-slate-700">{{ log.detail }}</td>
              <td class="py-2.5 px-6 text-right whitespace-nowrap">
                <span
                  class="inline-block px-2 py-0.5 text-xs rounded-full"
                  :class="log.ok ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700'"
                >
                  {{ log.ok ? '成功' : '失败' }}
                </span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <!-- Pagination -->
      <div class="px-6 py-3.5 border-t border-slate-100 bg-slate-50/40 flex items-center justify-between text-xs text-slate-500">
        <span>第 {{ page }} / {{ totalPages }} 页（每页 {{ pageSize }} 条）</span>
        <div class="flex items-center gap-2">
          <button
            type="button"
            :disabled="page <= 1"
            class="px-3 py-1 bg-white border border-slate-200 rounded-lg hover:bg-slate-100 disabled:opacity-40"
            @click="loadLogs(page - 1)"
          >
            上一页
          </button>
          <button
            type="button"
            :disabled="page >= totalPages"
            class="px-3 py-1 bg-white border border-slate-200 rounded-lg hover:bg-slate-100 disabled:opacity-40"
            @click="loadLogs(page + 1)"
          >
            下一页
          </button>
        </div>
      </div>
    </template>
  </section>
</template>
