export interface VirtualUser {
  username: string;
  passwordHash: string;
  disabled: boolean;
  uid: number;
  gid: number;
  gecos: string;
  homedir: string;
  shell: string;
}

export interface VirtualGroup {
  name: string;
  gid: number;
  members: string[];
}

export interface PublicVirtualUser {
  username: string;
  disabled: boolean;
  uid: number;
  gid: number;
  note: string;
  homedir: string;
  shell: string;
}

export function validateUsername(username: string): string {
  const clean = username.trim();
  if (!/^[a-zA-Z0-9._-]{2,32}$/.test(clean)) {
    throw new Error('用户名仅支持 2–32 位字母、数字、点、下划线或短横线');
  }
  return clean;
}

export function validateHomedir(homedir: string): string {
  const clean = homedir.trim();
  if (!clean.startsWith('/') || clean.includes(':') || clean.includes('\n') || clean.includes('\0')) {
    throw new Error('主目录必须为合法的 Linux 绝对路径（不能包含冒号或换行符）');
  }
  return clean.replace(/\/+$/, '') || '/';
}

export function sanitizeField(val: string): string {
  return (val || '').replace(/[:\r\n]/g, ' ').trim();
}

export function parseFtpdPasswd(raw: string): VirtualUser[] {
  const users: VirtualUser[] = [];
  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const parts = line.split(':');
    if (parts.length < 7) continue;

    const [username, rawHash, uidStr, gidStr, gecos, homedir, shell] = parts;
    const disabled = rawHash.startsWith('!');
    users.push({
      username,
      passwordHash: disabled ? rawHash.slice(1) : rawHash,
      disabled,
      uid: Number(uidStr) || 1000,
      gid: Number(gidStr) || 1000,
      gecos: gecos || '',
      homedir: homedir || '/',
      shell: shell || '/bin/false',
    });
  }
  return users;
}

export function serializeFtpdPasswd(users: VirtualUser[]): string {
  if (users.length === 0) return '';
  const lines = users.map((u) => {
    const hash = u.disabled ? `!${u.passwordHash}` : u.passwordHash;
    return [
      u.username,
      hash,
      String(u.uid),
      String(u.gid),
      sanitizeField(u.gecos),
      u.homedir,
      u.shell || '/bin/false',
    ].join(':');
  });
  return `${lines.join('\n')}\n`;
}

export function toPublicUser(u: VirtualUser): PublicVirtualUser {
  return {
    username: u.username,
    disabled: u.disabled,
    uid: u.uid,
    gid: u.gid,
    note: u.gecos,
    homedir: u.homedir,
    shell: u.shell,
  };
}

export function parseFtpdGroup(raw: string): VirtualGroup[] {
  const groups: VirtualGroup[] = [];
  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const parts = line.split(':');
    if (parts.length < 4) continue;
    const [name, , gidStr, membersStr] = parts;
    groups.push({
      name,
      gid: Number(gidStr) || 1000,
      members: membersStr
        ? membersStr
            .split(',')
            .map((m) => m.trim())
            .filter(Boolean)
        : [],
    });
  }
  return groups;
}
