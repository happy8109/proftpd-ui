import crypto from 'node:crypto';

export type LimitPreset = 'full' | 'upload_no_delete' | 'read_only';

export interface DirectoryLimitRule {
  id: string;
  directory: string;
  preset: LimitPreset;
  targetType: 'all' | 'users';
  users: string[];
  note: string;
}

const META_PREFIX = '# proftpd-ui-rule:';

export function validateLimitRule(rule: Partial<DirectoryLimitRule>): DirectoryLimitRule {
  const directory = (rule.directory || '').trim().replace(/\/+$/, '') || '/';
  if (!directory.startsWith('/') || /[\r\n"<>]/.test(directory)) {
    throw new Error(`无效的目录路径: ${directory}`);
  }

  const preset: LimitPreset =
    rule.preset === 'read_only' || rule.preset === 'upload_no_delete' || rule.preset === 'full'
      ? rule.preset
      : 'read_only';

  const targetType = rule.targetType === 'users' ? 'users' : 'all';
  const users = Array.isArray(rule.users)
    ? rule.users
        .map((u) => u.trim())
        .filter((u) => /^[a-zA-Z0-9._-]{1,32}$/.test(u))
    : [];

  if (targetType === 'users' && users.length === 0) {
    throw new Error(`目录 ${directory} 选择了“指定用户”，但未勾选任何用户`);
  }

  return {
    id: rule.id || crypto.randomUUID(),
    directory,
    preset,
    targetType,
    users,
    note: (rule.note || '').replace(/[\r\n]/g, ' ').trim(),
  };
}

export function parseLimitsConf(raw: string): DirectoryLimitRule[] {
  const rules: DirectoryLimitRule[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed.startsWith(META_PREFIX)) {
      const b64 = trimmed.slice(META_PREFIX.length).trim();
      try {
        const decoded = JSON.parse(Buffer.from(b64, 'base64').toString('utf8')) as Partial<DirectoryLimitRule>;
        rules.push(validateLimitRule(decoded));
      } catch {
        // ignore malformed metadata line
      }
    }
  }
  return rules;
}

function renderRuleBlock(rule: DirectoryLimitRule): string {
  const metaB64 = Buffer.from(JSON.stringify(rule), 'utf8').toString('base64');
  const lines: string[] = [
    `${META_PREFIX} ${metaB64}`,
    `<Directory "${rule.directory}">`,
  ];

  const userList = rule.users.join(' ');

  if (rule.preset === 'read_only') {
    lines.push('    <Limit WRITE>');
    if (rule.targetType === 'users') {
      lines.push(`        DenyUser ${userList}`);
    } else {
      lines.push('        DenyAll');
    }
    lines.push('    </Limit>');
  } else if (rule.preset === 'upload_no_delete') {
    lines.push('    <Limit DELE RMD XRMD RNFR RNTO>');
    if (rule.targetType === 'users') {
      lines.push(`        DenyUser ${userList}`);
    } else {
      lines.push('        DenyAll');
    }
    lines.push('    </Limit>');
  } else {
    // full control
    lines.push('    <Limit ALL>');
    if (rule.targetType === 'users') {
      lines.push(`        AllowUser ${userList}`);
    } else {
      lines.push('        AllowAll');
    }
    lines.push('    </Limit>');
  }

  lines.push('</Directory>');
  return lines.join('\n');
}

export function generateLimitsConf(rules: DirectoryLimitRule[]): string {
  const header = [
    '# Managed by ProFTPD UI — 请通过 Web 面板修改此文件',
    '# 更新时间: ' + new Date().toISOString(),
  ].join('\n');

  if (rules.length === 0) {
    return `${header}\n`;
  }

  const blocks = rules.map((r) => renderRuleBlock(validateLimitRule(r)));
  return `${header}\n\n${blocks.join('\n\n')}\n`;
}
