import { createRouter, createWebHistory } from 'vue-router';
import { api } from '../api/client';
import AppLayout from '../layouts/AppLayout.vue';
import LoginView from '../views/LoginView.vue';
import PlaceholderView from '../views/PlaceholderView.vue';
import SettingsView from '../views/SettingsView.vue';

const router = createRouter({
  history: createWebHistory(),
  routes: [
    {
      path: '/login',
      name: 'login',
      component: LoginView,
      meta: { public: true },
    },
    {
      path: '/',
      component: AppLayout,
      redirect: '/settings',
      children: [
        {
          path: 'files',
          name: 'files',
          component: PlaceholderView,
          meta: {
            title: '文件管理',
            milestone: 'M4',
            description: '支持目录浏览、上传下载、新建重命名、在线编辑，以及目录树一键移动目录与文件。',
          },
        },
        {
          path: 'users',
          name: 'users',
          component: PlaceholderView,
          meta: {
            title: '用户与权限',
            milestone: 'M3',
            description: '管理 ProFTPD 虚拟用户账号与目录访问权限（完全控制 / 仅上传 / 只读）。',
          },
        },
        {
          path: 'config',
          name: 'config',
          component: PlaceholderView,
          meta: {
            title: 'FTP 配置',
            milestone: 'M2',
            description: '可视化管理常用 ProFTPD 参数（被动端口段、中文编码、主目录锁定等）与服务重载。',
          },
        },
        {
          path: 'settings',
          name: 'settings',
          component: SettingsView,
          meta: { title: '系统设置' },
        },
      ],
    },
  ],
});

router.beforeEach(async (to) => {
  if (to.meta.public) return true;
  try {
    const status = await api.authStatus();
    if (!status.authenticated) {
      return { name: 'login' };
    }
    return true;
  } catch {
    return { name: 'login' };
  }
});

export default router;
