<script setup lang="ts">
import { HardDrive, Lock, User } from 'lucide-vue-next';
import { onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { api } from '../api/client';

const router = useRouter();
const loading = ref(true);
const initialized = ref(true);
const username = ref('admin');
const password = ref('');
const confirmPassword = ref('');
const submitting = ref(false);
const errorMsg = ref('');

onMounted(async () => {
  try {
    const status = await api.authStatus();
    if (status.authenticated) {
      router.replace('/settings');
      return;
    }
    initialized.value = status.initialized;
  } catch (err) {
    errorMsg.value = err instanceof Error ? err.message : '无法连接后端服务';
  } finally {
    loading.value = false;
  }
});

async function handleSubmit() {
  errorMsg.value = '';
  if (!initialized.value && password.value !== confirmPassword.value) {
    errorMsg.value = '两次输入的密码不一致';
    return;
  }
  submitting.value = true;
  try {
    if (initialized.value) {
      await api.login(username.value, password.value);
    } else {
      await api.setup(username.value, password.value);
    }
    router.replace('/settings');
  } catch (err) {
    errorMsg.value = err instanceof Error ? err.message : '操作失败';
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <div class="min-h-screen flex items-center justify-center bg-slate-100 px-4">
    <div class="w-full max-w-sm bg-white rounded-2xl shadow-sm border border-slate-200 p-7">
      <div class="flex flex-col items-center mb-6">
        <div class="w-11 h-11 rounded-xl bg-blue-600 text-white flex items-center justify-center mb-3">
          <HardDrive class="w-5 h-5" />
        </div>
        <h1 class="text-xl font-semibold text-slate-800">ProFTPD 管理面板</h1>
        <p class="text-sm text-slate-500 mt-1">
          {{ initialized ? '请登录管理员账号' : '首次使用，请设置管理员账号' }}
        </p>
      </div>

      <div v-if="loading" class="text-center py-6 text-sm text-slate-400">正在检查服务状态...</div>

      <form v-else class="space-y-4" @submit.prevent="handleSubmit">
        <div>
          <label class="block text-sm font-medium text-slate-700 mb-1">用户名</label>
          <div class="relative">
            <User class="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              v-model="username"
              type="text"
              required
              autocomplete="username"
              class="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
              placeholder="请输入用户名"
            />
          </div>
        </div>

        <div>
          <label class="block text-sm font-medium text-slate-700 mb-1">密码</label>
          <div class="relative">
            <Lock class="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              v-model="password"
              type="password"
              required
              minlength="6"
              autocomplete="current-password"
              class="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
              placeholder="请输入密码（至少 6 位）"
            />
          </div>
        </div>

        <div v-if="!initialized">
          <label class="block text-sm font-medium text-slate-700 mb-1">确认密码</label>
          <div class="relative">
            <Lock class="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              v-model="confirmPassword"
              type="password"
              required
              minlength="6"
              class="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
              placeholder="请再次输入密码"
            />
          </div>
        </div>

        <div
          v-if="errorMsg"
          class="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2"
        >
          {{ errorMsg }}
        </div>

        <button
          type="submit"
          :disabled="submitting"
          class="w-full py-2.5 px-4 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-sm font-medium rounded-lg transition-colors"
        >
          {{ submitting ? '处理中...' : initialized ? '登 录' : '完成初始化并进入' }}
        </button>
      </form>
    </div>
  </div>
</template>
