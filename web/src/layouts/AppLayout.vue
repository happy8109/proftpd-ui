<script setup lang="ts">
import {
  FolderOpen,
  HardDrive,
  LogOut,
  ScrollText,
  Settings,
  ShieldAlert,
  Sliders,
  Users,
} from 'lucide-vue-next';
import { onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api } from '../api/client';
import ProftpdSetupWizardModal from '../components/ProftpdSetupWizardModal.vue';

const route = useRoute();
const router = useRouter();
const username = ref('admin');
const serverHost = ref('');
const wizardOpen = ref(false);

const navItems = [
  { name: 'files', label: '文件管理', icon: FolderOpen, path: '/files' },
  { name: 'users', label: '用户与权限', icon: Users, path: '/users' },
  { name: 'config', label: 'FTP 配置', icon: Sliders, path: '/config' },
  { name: 'ip-acl', label: '黑白名单', icon: ShieldAlert, path: '/ip-acl' },
  { name: 'audit-logs', label: '操作日志', icon: ScrollText, path: '/audit-logs' },
  { name: 'settings', label: '系统设置', icon: Settings, path: '/settings' },
];

onMounted(async () => {
  try {
    const [auth, settings] = await Promise.all([api.authStatus(), api.getSettings()]);
    if (auth.username) username.value = auth.username;
    serverHost.value = settings.ssh.host || '未配置服务器';

    if (settings.ssh.host && settings.ssh.username && !sessionStorage.getItem('proftpd_wizard_dismissed')) {
      const env = await api.checkProftpdEnv();
      if (env.configured && env.ok && !env.proftpdInstalled) {
        wizardOpen.value = true;
      }
    }
  } catch {
    // ignore
  }
});

function closeWizard() {
  wizardOpen.value = false;
  sessionStorage.setItem('proftpd_wizard_dismissed', '1');
}

async function handleLogout() {
  try {
    await api.logout();
  } finally {
    await router.replace('/login');
  }
}
</script>

<template>
  <div class="min-h-screen bg-slate-100/80">
    <!-- Centered unified shell: keeps sidebar and content cohesive on widescreens -->
    <div class="max-w-7xl mx-auto min-h-screen flex bg-slate-50 border-x border-slate-200/80 shadow-sm">
      <!-- Sidebar -->
      <aside class="w-52 bg-white border-r border-slate-200 flex flex-col shrink-0">
        <div class="h-14 px-5 flex items-center gap-2.5 border-b border-slate-100">
          <div class="w-8 h-8 rounded-lg bg-blue-600 text-white flex items-center justify-center">
            <HardDrive class="w-4 h-4" />
          </div>
          <span class="font-semibold text-slate-800 tracking-tight">ProFTPD 面板</span>
        </div>

        <nav class="flex-1 p-3 space-y-1">
          <router-link
            v-for="item in navItems"
            :key="item.name"
            :to="item.path"
            class="flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors"
            :class="
              route.name === item.name
                ? 'bg-blue-50 text-blue-700'
                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
            "
          >
            <component :is="item.icon" class="w-4 h-4" />
            <span>{{ item.label }}</span>
          </router-link>
        </nav>

        <div class="p-3 border-t border-slate-100 text-xs text-slate-400">
          <div class="px-2 py-1 truncate" :title="serverHost">目标：{{ serverHost }}</div>
        </div>
      </aside>

      <!-- Main area -->
      <div class="flex-1 flex flex-col min-w-0">
        <header class="h-14 bg-white border-b border-slate-200 px-6 flex items-center justify-between">
          <h1 class="text-base font-semibold text-slate-800">
            {{ route.meta.title || '管理面板' }}
          </h1>
          <div class="flex items-center gap-4 text-sm">
            <span class="text-slate-500">{{ username }}</span>
            <button
              type="button"
              class="inline-flex items-center gap-1.5 text-slate-500 hover:text-red-600 transition-colors"
              @click="handleLogout"
            >
              <LogOut class="w-4 h-4" />
              <span>退出</span>
            </button>
          </div>
        </header>

        <main class="flex-1 p-6">
          <router-view />
        </main>
      </div>
    </div>

    <ProftpdSetupWizardModal
      :open="wizardOpen"
      @close="closeWizard"
      @completed="closeWizard"
    />
  </div>
</template>
