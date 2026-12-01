<script setup lang="ts">
import { useRoute } from 'vue-router';

const route = useRoute();
</script>

<template>
  <div class="bg-white rounded-xl border border-slate-200 p-10 text-center">
    <div class="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-medium bg-blue-50 text-blue-700 mb-3">
      计划阶段：{{ route.meta.milestone }}
    </div>
    <h2 class="text-lg font-semibold text-slate-800">{{ route.meta.title }}</h2>
    <p class="text-sm text-slate-500 mt-2 max-w-md mx-auto">
      {{ route.meta.description }}
    </p>
  </div>
</template>
