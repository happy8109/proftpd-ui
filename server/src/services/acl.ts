export type AccessLevel = 'rw' | 'ro' | 'none';

export interface AclUserEntry {
  name: string;
  access: AccessLevel;
  explicit: boolean;
  isOwner: boolean;
  hasDefault: boolean;
  rawPerms: string;
  virtualUsers: string[];
}

export interface ParsedAclResponse {
  path: string;
  isDirectory: boolean;
  owner: string;
  group: string;
  otherAccess: AccessLevel;
  otherRawPerms: string;
  entries: AclUserEntry[];
}

export function permsToLevel(perms: string): AccessLevel {
  const clean = perms.trim().toLowerCase();
  if (clean.includes('r') && clean.includes('w')) return 'rw';
  if (clean.includes('r')) return 'ro';
  return 'none';
}

export function levelToPerms(level: AccessLevel, isDirectory: boolean): string {
  if (level === 'rw') return isDirectory ? 'rwx' : 'rw-';
  if (level === 'ro') return isDirectory ? 'r-x' : 'r--';
  return '---';
}

export function levelToDirDefaultPerms(level: AccessLevel): string {
  if (level === 'rw') return 'rwx';
  if (level === 'ro') return 'r-x';
  return '---';
}

export function parseGetfaclOutput(
  targetPath: string,
  isDirectory: boolean,
  raw: string,
  uidToVirtualUsers: Map<string, string[]> = new Map()
): ParsedAclResponse {
  let owner = '';
  let group = '';
  let ownerPerms = 'rwx';
  let otherPerms = 'r-x';

  const explicitUsers = new Map<string, string>();
  const defaultUsers = new Set<string>();

  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    if (line.startsWith('# owner:')) {
      owner = line.slice('# owner:'.length).trim();
      continue;
    }
    if (line.startsWith('# group:')) {
      group = line.slice('# group:'.length).trim();
      continue;
    }
    if (line.startsWith('#')) continue;

    // Strip inline effective comment like "\t#effective:r-x"
    const effectiveMatch = line.match(/#effective:([rwx-]{3})/i);
    const mainPart = line.split('#')[0].trim();
    const parts = mainPart.split(':');

    if (parts[0] === 'default' && parts[1] === 'user' && parts[2]) {
      defaultUsers.add(parts[2]);
      continue;
    }

    if (parts[0] === 'user') {
      const uname = parts[1];
      const perms = effectiveMatch ? effectiveMatch[1] : parts[2] || '---';
      if (!uname) {
        ownerPerms = perms;
      } else {
        explicitUsers.set(uname, perms);
      }
      continue;
    }

    if (parts[0] === 'other' && parts[2]) {
      otherPerms = parts[2];
    }
  }

  const entries: AclUserEntry[] = [];
  const seen = new Set<string>();

  if (owner) {
    seen.add(owner);
    const perms = explicitUsers.get(owner) || ownerPerms;
    entries.push({
      name: owner,
      access: permsToLevel(perms),
      explicit: explicitUsers.has(owner),
      isOwner: true,
      hasDefault: defaultUsers.has(owner),
      rawPerms: perms,
      virtualUsers: uidToVirtualUsers.get(owner) || [],
    });
  }

  for (const [uname, perms] of explicitUsers.entries()) {
    if (seen.has(uname)) continue;
    seen.add(uname);
    entries.push({
      name: uname,
      access: permsToLevel(perms),
      explicit: true,
      isOwner: false,
      hasDefault: defaultUsers.has(uname),
      rawPerms: perms,
      virtualUsers: uidToVirtualUsers.get(uname) || [],
    });
  }

  // Also include any known mapped FTP system users that aren't explicitly listed yet
  for (const [sysUser, vUsers] of uidToVirtualUsers.entries()) {
    if (seen.has(sysUser)) continue;
    seen.add(sysUser);
    entries.push({
      name: sysUser,
      access: permsToLevel(otherPerms),
      explicit: false,
      isOwner: false,
      hasDefault: defaultUsers.has(sysUser),
      rawPerms: otherPerms,
      virtualUsers: vUsers,
    });
  }

  return {
    path: targetPath,
    isDirectory,
    owner,
    group,
    otherAccess: permsToLevel(otherPerms),
    otherRawPerms: otherPerms,
    entries,
  };
}

export function validateAclUserName(name: string): string {
  const clean = name.trim();
  if (!/^[a-zA-Z0-9._-]{1,32}$/.test(clean)) {
    throw new Error(`无效的用户名: ${name}`);
  }
  return clean;
}
