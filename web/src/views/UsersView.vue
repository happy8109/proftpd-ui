<script setup lang="ts">
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FolderLock,
  Pencil,
  Plus,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-vue-next';
import { onMounted, reactive, ref } from 'vue';
import {
  api,
  type DirectoryLimitRule,
  type LimitPreset,
  type VirtualUser,
} from '../api/client';

const activeTab = ref<'users' | 'limits'>('users');
const loading = ref(true);
const errorMsg = ref('');
const successMsg = ref('');

const users = ref<VirtualUser[]>([]);
const defaultUid = ref(1000);
const defaultGid = ref(1000);
const allowedRoots = ref<string[]>(['/srv/ftp']);
const rules = ref<DirectoryLimitRule[]>([]);

// User modal state
const userModalOpen = ref(false);
const editingUsername = ref<string | null>(null);
const showUserAdvanced = ref(false);
const savingUser = ref(false);
const userForm = reactive({
  username: '',
  password: '',
  homedir: '/srv/ftp',
  note: '',
  uid: 1000,
  gid: 1000,
  createHomeDir: true,
});

// Limit rule modal state
const ruleModalOpen = ref(false);
const editingRuleId = ref<string | null>(null);
const savingRules = ref(false);
const ruleForm = reactive<{
  directory: string;
  preset: LimitPreset;
  targetType: 'all' | 'users';
  users: string[];
  note: string;
}>({
  directory: '/srv/ftp',
  preset: 'read_only',
  targetType: 'all',
  users: [],
  note: '',
});

const presetMeta: Record<LimitPreset, { label: string; desc: string; badge: string }> = {
  full: {
    label: '完全控制',
    desc: '允许浏览、下载、上传、新建目录、重命名和删除',
    badge: 'bg-blue-50 text-blue-700',
  },
  upload_no_delete: {
    label: '仅上传（不可删）',
    desc: '允许浏览、下载、上传和建目录，禁止删除或改名',
    badge: 'bg-amber-50 text-amber-700',
  },
  read_only: {
    label: '只读',
    desc: '仅允许浏览目录和下载文件，禁止任何写入操作',
    badge: 'bg-slate-100 text-slate-700',
  },
};

async function loadData() {
  loading.value = true;
  errorMsg.value = '';
  try {
    const [uRes, lRes] = await Promise.allSettled([api.getUsers(), api.getLimits()]);
    if (uRes.status === 'fulfilled') {
      users.value = uRes.value.users;
      defaultUid.value = uRes.value.defaultUid;
      defaultGid.value = uRes.value.defaultGid;
      allowedRoots.value = uRes.value.allowedRoots;
    } else {
      errorMsg.value = uRes.reason instanceof Error ? uRes.reason.message : '加载用户失败';
    }
    if (lRes.status === 'fulfilled') {
      rules.value = lRes.value.rules;
    }
  } finally {
    loading.value = false;
  }
}

onMounted(loadData);

function openCreateUser() {
  editingUsername.value = null;
  showUserAdvanced.value = false;
  userForm.username = '';
  userForm.password = '';
  userForm.homedir = allowedRoots.value[0] || '/srv/ftp';
  userForm.note = '';
  userForm.uid = defaultUid.value;
  userForm.gid = defaultGid.value;
  userForm.createHomeDir = true;
  userModalOpen.value = true;
}

function openEditUser(u: VirtualUser) {
  editingUsername.value = u.username;
  showUserAdvanced.value = false;
  userForm.username = u.username;
  userForm.password = '';
  userForm.homedir = u.homedir;
  userForm.note = u.note;
  userForm.uid = u.uid;
  userForm.gid = u.gid;
  userForm.createHomeDir = false;
  userModalOpen.value = true;
}

async function submitUser() {
  savingUser.value = true;
  errorMsg.value = '';
  successMsg.value = '';
  try {
    if (editingUsername.value) {
      await api.updateUser(editingUsername.value, {
        ...(userForm.password ? { password: userForm.password } : {}),
        homedir: userForm.homedir,
        note: userForm.note,
        uid: userForm.uid,
        gid: userForm.gid,
      });
      successMsg.value = `用户 ${editingUsername.value} 已更新`;
    } else {
      await api.createUser({
        username: userForm.username,
        password: userForm.password,
        homedir: userForm.homedir,
        note: userForm.note,
        uid: userForm.uid,
        gid: userForm.gid,
        createHomeDir: userForm.createHomeDir,
      });
      successMsg.value = `用户 ${userForm.username} 已创建`;
    }
    userModalOpen.value = false;
    await loadData();
  } catch (err) {
    errorMsg.value = err instanceof Error ? err.message : '保存用户失败';
  } finally {
    savingUser.value = false;
  }
}

async function toggleUserDisabled(u: VirtualUser) {
  errorMsg.value = '';
  successMsg.value = '';
  try {
    await api.updateUser(u.username, { disabled: !u.disabled });
    successMsg.value = `用户 ${u.username} 已${u.disabled ? '启用' : '停用'}`;
    await loadData();
  } catch (err) {
    errorMsg.value = err instanceof Error ? err.message : '操作失败';
  }
}

async function handleDeleteUser(u: VirtualUser) {
  if (!window.confirm(`确认删除 FTP 用户“${u.username}”吗？\n（不会删除磁盘上的文件，仅移除登录账号）`)) {
    return;
  }
  errorMsg.value = '';
  successMsg.value = '';
  try {
    await api.deleteUser(u.username);
    successMsg.value = `用户 ${u.username} 已删除`;
    await loadData();
  } catch (err) {
    errorMsg.value = err instanceof Error ? err.message : '删除失败';
  }
}

function openCreateRule() {
  editingRuleId.value = null;
  ruleForm.directory = allowedRoots.value[0] || '/srv/ftp';
  ruleForm.preset = 'read_only';
  ruleForm.targetType = 'all';
  ruleForm.users = [];
  ruleForm.note = '';
  ruleModalOpen.value = true;
}

function openEditRule(r: DirectoryLimitRule) {
  editingRuleId.value = r.id;
  ruleForm.directory = r.directory;
  ruleForm.preset = r.preset;
  ruleForm.targetType = r.targetType;
  ruleForm.users = [...r.users];
  ruleForm.note = r.note;
  ruleModalOpen.value = true;
}

function toggleRuleUser(username: string) {
  const idx = ruleForm.users.indexOf(username);
  if (idx >= 0) ruleForm.users.splice(idx, 1);
  else ruleForm.users.push(username);
}

async function persistRules(nextRules: DirectoryLimitRule[], msg: string) {
  savingRules.value = true;
  errorMsg.value = '';
  successMsg.value = '';
  try {
    const res = await api.saveLimits(nextRules);
    rules.value = res.rules;
    successMsg.value = msg;
    ruleModalOpen.value = false;
  } catch (err) {
    errorMsg.value = err instanceof Error ? err.message : '保存目录权限规则失败';
  } finally {
    savingRules.value = false;
  }
}

async function submitRule() {
  const newRule: DirectoryLimitRule = {
    id: editingRuleId.value || crypto.randomUUID(),
    directory: ruleForm.directory.trim(),
    preset: ruleForm.preset,
    targetType: ruleForm.targetType,
    users: ruleForm.targetType === 'users' ? [...ruleForm.users] : [],
    note: ruleForm.note.trim(),
  };

  const next = editingRuleId.value
    ? rules.value.map((r) => (r.id === editingRuleId.value ? newRule : r))
    : [...rules.value, newRule];

  await persistRules(next, '目录访问权限已保存并通过校验生效');
}

async function deleteRule(id: string) {
  if (!window.confirm('确认移除这条目录权限规则吗？')) return;
  const next = rules.value.filter((r) => r.id !== id);
  await persistRules(next, '已移除目录权限规则并重载生效');
}
</script>

<template>
  <div class="space-y-5">
    <!-- Tabs Header -->
    <div class="flex items-center justify-between flex-wrap gap-3">
      <div class="inline-flex bg-slate-200/70 p-1 rounded-lg">
        <button
          type="button"
          class="inline-flex items-center gap-1.5 px-4 py-1.5 text-sm font-medium rounded-md transition-colors"
          :class="activeTab === 'users' ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-600 hover:text-slate-900'"
          @click="activeTab = 'users'"
        >
          <Users class="w-4 h-4" />
          <span>虚拟用户 ({{ users.length }})</span>
        </button>
        <button
          type="button"
          class="inline-flex items-center gap-1.5 px-4 py-1.5 text-sm font-medium rounded-md transition-colors"
          :class="activeTab === 'limits' ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-600 hover:text-slate-900'"
          @click="activeTab = 'limits'"
        >
          <FolderLock class="w-4 h-4" />
          <span>目录访问权限 ({{ rules.length }})</span>
        </button>
      </div>

      <button
        v-if="activeTab === 'users'"
        type="button"
        class="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors"
        @click="openCreateUser"
      >
        <UserPlus class="w-4 h-4" />
        <span>新增用户</span>
      </button>

      <button
        v-else
        type="button"
        class="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors"
        @click="openCreateRule"
      >
        <Plus class="w-4 h-4" />
        <span>新增目录权限</span>
      </button>
    </div>

    <!-- Alerts -->
    <div
      v-if="successMsg"
      class="bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl px-4 py-3 text-sm flex items-center gap-2"
    >
      <CheckCircle2 class="w-4 h-4 text-emerald-600 shrink-0" />
      <span>{{ successMsg }}</span>
    </div>

    <div
      v-if="errorMsg"
      class="bg-red-50 border border-red-200 text-red-700 rounded-xl px-4 py-3 text-sm whitespace-pre-wrap flex items-start gap-2"
    >
      <AlertTriangle class="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
      <span>{{ errorMsg }}</span>
    </div>

    <div v-if="loading" class="text-sm text-slate-400 py-10 text-center">正在加载数据...</div>

    <!-- Users Tab -->
    <section v-else-if="activeTab === 'users'" class="bg-white rounded-xl border border-slate-200 overflow-hidden">
      <div v-if="users.length === 0" class="p-10 text-center text-sm text-slate-400">
        暂无虚拟用户，点击右上角“新增用户”创建第一个 FTP 账号。
      </div>
      <div v-else class="overflow-x-auto">
        <table class="w-full text-sm">
          <thead class="bg-slate-50 border-b border-slate-200 text-left text-xs text-slate-500">
            <tr>
              <th class="py-3 px-5 font-medium">用户名</th>
              <th class="py-3 px-4 font-medium">主目录</th>
              <th class="py-3 px-4 font-medium">备注</th>
              <th class="py-3 px-4 font-medium">状态</th>
              <th class="py-3 px-5 font-medium text-right">操作</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-100">
            <tr v-for="u in users" :key="u.username" class="hover:bg-slate-50/60">
              <td class="py-3 px-5 font-medium text-slate-800">{{ u.username }}</td>
              <td class="py-3 px-4 font-mono text-xs text-slate-600">{{ u.homedir }}</td>
              <td class="py-3 px-4 text-slate-500">{{ u.note || '-' }}</td>
              <td class="py-3 px-4">
                <span
                  class="inline-block px-2 py-0.5 text-xs rounded-full"
                  :class="u.disabled ? 'bg-slate-100 text-slate-500' : 'bg-emerald-50 text-emerald-700'"
                >
                  {{ u.disabled ? '已停用' : '正常' }}
                </span>
              </td>
              <td class="py-3 px-5 text-right space-x-2 whitespace-nowrap">
                <button
                  type="button"
                  class="text-xs text-blue-600 hover:underline"
                  @click="openEditUser(u)"
                >
                  编辑
                </button>
                <button
                  type="button"
                  class="text-xs text-slate-600 hover:underline"
                  @click="toggleUserDisabled(u)"
                >
                  {{ u.disabled ? '启用' : '停用' }}
                </button>
                <button
                  type="button"
                  class="text-xs text-red-600 hover:underline"
                  @click="handleDeleteUser(u)"
                >
                  删除
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <!-- Directory Limits Tab -->
    <section v-else class="bg-white rounded-xl border border-slate-200 overflow-hidden">
      <div v-if="rules.length === 0" class="p-10 text-center text-sm text-slate-400">
        尚未配置目录访问权限规则（默认所有用户在各自目录拥有常规读写权限）。
      </div>
      <div v-else class="divide-y divide-slate-100">
        <div
          v-for="r in rules"
          :key="r.id"
          class="p-4 px-5 flex flex-wrap items-center justify-between gap-4 hover:bg-slate-50/60"
        >
          <div class="space-y-1">
            <div class="flex items-center gap-2.5 flex-wrap">
              <span class="font-mono text-sm font-medium text-slate-800">{{ r.directory }}</span>
              <span class="px-2 py-0.5 text-xs rounded-full font-medium" :class="presetMeta[r.preset].badge">
                {{ presetMeta[r.preset].label }}
              </span>
            </div>
            <div class="text-xs text-slate-500 flex flex-wrap gap-x-3">
              <span>适用对象：{{ r.targetType === 'all' ? '全部用户' : r.users.join(', ') }}</span>
              <span v-if="r.note">备注：{{ r.note }}</span>
            </div>
          </div>

          <div class="flex items-center gap-2">
            <button
              type="button"
              class="p-1.5 text-slate-500 hover:text-blue-600 rounded-lg hover:bg-slate-100"
              title="编辑"
              @click="openEditRule(r)"
            >
              <Pencil class="w-4 h-4" />
            </button>
            <button
              type="button"
              class="p-1.5 text-slate-500 hover:text-red-600 rounded-lg hover:bg-slate-100"
              title="删除"
              @click="deleteRule(r.id)"
            >
              <Trash2 class="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
    </section>

    <!-- User Modal -->
    <div
      v-if="userModalOpen"
      class="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
      @click.self="userModalOpen = false"
    >
      <div class="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-md p-6">
        <div class="flex items-center justify-between mb-4">
          <h3 class="text-base font-semibold text-slate-800">
            {{ editingUsername ? `编辑用户：${editingUsername}` : '新增虚拟用户' }}
          </h3>
          <button type="button" class="text-slate-400 hover:text-slate-600" @click="userModalOpen = false">
            <X class="w-5 h-5" />
          </button>
        </div>

        <form class="space-y-4" @submit.prevent="submitUser">
          <div v-if="!editingUsername">
            <label class="block text-sm font-medium text-slate-700 mb-1">用户名</label>
            <input
              v-model="userForm.username"
              type="text"
              required
              placeholder="例如 zhangsan"
              class="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          <div>
            <label class="block text-sm font-medium text-slate-700 mb-1">
              {{ editingUsername ? '重置密码（留空不修改）' : '登录密码' }}
            </label>
            <input
              v-model="userForm.password"
              type="password"
              :required="!editingUsername"
              minlength="4"
              placeholder="至少 4 位"
              class="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          <div>
            <label class="block text-sm font-medium text-slate-700 mb-1">FTP 主目录</label>
            <input
              v-model="userForm.homedir"
              type="text"
              required
              placeholder="/srv/ftp/zhangsan"
              class="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          <div>
            <label class="block text-sm font-medium text-slate-700 mb-1">备注（可选）</label>
            <input
              v-model="userForm.note"
              type="text"
              placeholder="例如 财务部上传账号"
              class="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          <label v-if="!editingUsername" class="flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
            <input v-model="userForm.createHomeDir" type="checkbox" class="w-4 h-4 accent-blue-600" />
            <span>自动创建主目录并初始化可写权限</span>
          </label>

          <!-- Advanced UID/GID -->
          <div class="pt-2 border-t border-slate-100">
            <button
              type="button"
              class="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-800"
              @click="showUserAdvanced = !showUserAdvanced"
            >
              <ChevronDown v-if="showUserAdvanced" class="w-3.5 h-3.5" />
              <ChevronRight v-else class="w-3.5 h-3.5" />
              <span>高级选项（系统映射 UID / GID）</span>
            </button>
            <div v-if="showUserAdvanced" class="grid grid-cols-2 gap-3 mt-2.5">
              <div>
                <label class="block text-xs text-slate-600 mb-1">UID</label>
                <input
                  v-model.number="userForm.uid"
                  type="number"
                  class="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label class="block text-xs text-slate-600 mb-1">GID</label>
                <input
                  v-model.number="userForm.gid"
                  type="number"
                  class="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
                />
              </div>
            </div>
          </div>

          <div class="flex justify-end gap-2 pt-2">
            <button
              type="button"
              class="px-4 py-2 text-sm text-slate-600 hover:bg-slate-100 rounded-lg"
              @click="userModalOpen = false"
            >
              取消
            </button>
            <button
              type="submit"
              :disabled="savingUser"
              class="px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-lg"
            >
              {{ savingUser ? '保存中...' : '确定保存' }}
            </button>
          </div>
        </form>
      </div>
    </div>

    <!-- Directory Limit Rule Modal -->
    <div
      v-if="ruleModalOpen"
      class="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
      @click.self="ruleModalOpen = false"
    >
      <div class="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-lg p-6">
        <div class="flex items-center justify-between mb-4">
          <h3 class="text-base font-semibold text-slate-800">
            {{ editingRuleId ? '编辑目录权限规则' : '新增目录权限规则' }}
          </h3>
          <button type="button" class="text-slate-400 hover:text-slate-600" @click="ruleModalOpen = false">
            <X class="w-5 h-5" />
          </button>
        </div>

        <form class="space-y-4" @submit.prevent="submitRule">
          <div>
            <label class="block text-sm font-medium text-slate-700 mb-1">目标目录路径</label>
            <input
              v-model="ruleForm.directory"
              type="text"
              required
              placeholder="/srv/ftp/public"
              class="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          <div>
            <label class="block text-sm font-medium text-slate-700 mb-2">权限级别</label>
            <div class="space-y-2">
              <label
                v-for="(meta, key) in presetMeta"
                :key="key"
                class="flex items-start gap-3 p-3 rounded-lg border cursor-pointer transition-colors"
                :class="
                  ruleForm.preset === key
                    ? 'border-blue-500 bg-blue-50/40'
                    : 'border-slate-200 hover:bg-slate-50'
                "
              >
                <input
                  v-model="ruleForm.preset"
                  type="radio"
                  :value="key"
                  class="mt-1 accent-blue-600"
                />
                <div>
                  <div class="text-sm font-medium text-slate-800">{{ meta.label }}</div>
                  <div class="text-xs text-slate-500 mt-0.5">{{ meta.desc }}</div>
                </div>
              </label>
            </div>
          </div>

          <div>
            <label class="block text-sm font-medium text-slate-700 mb-1">适用对象</label>
            <div class="flex items-center gap-4 text-sm">
              <label class="inline-flex items-center gap-1.5 cursor-pointer">
                <input v-model="ruleForm.targetType" type="radio" value="all" class="accent-blue-600" />
                <span>全部用户</span>
              </label>
              <label class="inline-flex items-center gap-1.5 cursor-pointer">
                <input v-model="ruleForm.targetType" type="radio" value="users" class="accent-blue-600" />
                <span>指定用户</span>
              </label>
            </div>

            <div v-if="ruleForm.targetType === 'users'" class="mt-2 flex flex-wrap gap-2">
              <button
                v-for="u in users"
                :key="u.username"
                type="button"
                class="px-2.5 py-1 text-xs rounded-full border transition-colors"
                :class="
                  ruleForm.users.includes(u.username)
                    ? 'bg-blue-600 text-white border-blue-600'
                    : 'bg-white text-slate-600 border-slate-300 hover:border-blue-400'
                "
                @click="toggleRuleUser(u.username)"
              >
                {{ u.username }}
              </button>
              <span v-if="users.length === 0" class="text-xs text-slate-400">暂无可选用户</span>
            </div>
          </div>

          <div>
            <label class="block text-sm font-medium text-slate-700 mb-1">备注（可选）</label>
            <input
              v-model="ruleForm.note"
              type="text"
              placeholder="例如 公共下载区只读"
              class="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          <div class="flex justify-end gap-2 pt-2">
            <button
              type="button"
              class="px-4 py-2 text-sm text-slate-600 hover:bg-slate-100 rounded-lg"
              @click="ruleModalOpen = false"
            >
              取消
            </button>
            <button
              type="submit"
              :disabled="savingRules"
              class="px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-lg"
            >
              {{ savingRules ? '校验并保存中...' : '保存并生效' }}
            </button>
          </div>
        </form>
      </div>
    </div>
  </div>
</template>
