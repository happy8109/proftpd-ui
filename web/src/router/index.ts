import { createRouter, createWebHistory } from 'vue-router';
import { api } from '../api/client';
import AppLayout from '../layouts/AppLayout.vue';
import AuditLogsView from '../views/AuditLogsView.vue';
import ConfigView from '../views/ConfigView.vue';
import FilesView from '../views/FilesView.vue';
import IpAclView from '../views/IpAclView.vue';
import LoginView from '../views/LoginView.vue';
import SettingsView from '../views/SettingsView.vue';
import UsersView from '../views/UsersView.vue';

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
      redirect: '/files',
      children: [
        {
          path: 'files',
          name: 'files',
          component: FilesView,
          meta: { title: '文件管理' },
        },
        {
          path: 'users',
          name: 'users',
          component: UsersView,
          meta: { title: '用户与权限' },
        },
        {
          path: 'config',
          name: 'config',
          component: ConfigView,
          meta: { title: 'FTP 配置' },
        },
        {
          path: 'ip-acl',
          name: 'ip-acl',
          component: IpAclView,
          meta: { title: '黑白名单' },
        },
        {
          path: 'audit-logs',
          name: 'audit-logs',
          component: AuditLogsView,
          meta: { title: '操作日志' },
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
