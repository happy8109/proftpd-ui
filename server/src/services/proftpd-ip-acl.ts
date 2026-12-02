import net from 'node:net';

export type IpAclMode = 'disabled' | 'whitelist' | 'blacklist';

export interface IpAclEntry {
  target: string;
  note: string;
  enabled: boolean;
}

export interface IpAclConfig {
  mode: IpAclMode;
  entries: IpAclEntry[];
}

const META_PREFIX = '# proftpd-ui-ip-acl:';

export function validateIpOrCidr(raw: string): string {
  const clean = raw.trim();
  if (!clean) throw new Error('IP 或网段不能为空');

  if (clean.includes('/')) {
    const [ip, prefixStr, extra] = clean.split('/');
    if (extra !== undefined || !ip || !prefixStr) {
      throw new Error(`无效的 CIDR 网段格式: ${clean}`);
    }
    const ipVersion = net.isIP(ip);
    const prefix = Number(prefixStr);
    if (ipVersion === 4) {
      if (!Number.isInteger(prefix) || prefix < 0 || prefix > 32) {
        throw new Error(`无效的 IPv4 掩码位数: ${clean}`);
      }
      return `${ip}/${prefix}`;
    }
    if (ipVersion === 6) {
      if (!Number.isInteger(prefix) || prefix < 0 || prefix > 128) {
        throw new Error(`无效的 IPv6 掩码位数: ${clean}`);
      }
      return `${ip}/${prefix}`;
    }
    throw new Error(`无效的 IP 地址: ${clean}`);
  }

  if (net.isIP(clean) === 0) {
    throw new Error(`无效的 IP 地址或网段（示例：192.168.9.10 或 192.168.9.0/24）: ${clean}`);
  }
  return clean;
}

export function validateIpAclConfig(input: Partial<IpAclConfig>): IpAclConfig {
  const mode: IpAclMode =
    input.mode === 'whitelist' || input.mode === 'blacklist' ? input.mode : 'disabled';

  const seen = new Set<string>();
  const entries: IpAclEntry[] = [];

  for (const item of input.entries || []) {
    const target = validateIpOrCidr(item.target || '');
    if (seen.has(target)) continue;
    seen.add(target);
    entries.push({
      target,
      note: (item.note || '').replace(/[\r\n]/g, ' ').trim(),
      enabled: item.enabled !== false,
    });
  }

  const activeCount = entries.filter((e) => e.enabled).length;
  if (mode === 'whitelist' && activeCount === 0) {
    throw new Error('白名单模式至少需要启用 1 条允许访问的 IP 或网段，防止锁死所有客户端');
  }

  return { mode, entries };
}

export function parseIpAclConf(raw: string): IpAclConfig {
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed.startsWith(META_PREFIX)) {
      const b64 = trimmed.slice(META_PREFIX.length).trim();
      try {
        const parsed = JSON.parse(Buffer.from(b64, 'base64').toString('utf8')) as Partial<IpAclConfig>;
        const mode: IpAclMode =
          parsed.mode === 'whitelist' || parsed.mode === 'blacklist' ? parsed.mode : 'disabled';
        const entries = Array.isArray(parsed.entries)
          ? parsed.entries
              .filter((e) => e && typeof e.target === 'string' && e.target.trim())
              .map((e) => ({
                target: e.target.trim(),
                note: String(e.note || '').trim(),
                enabled: e.enabled !== false,
              }))
          : [];
        return { mode, entries };
      } catch {
        // fallback below
      }
    }
  }

  return { mode: 'disabled', entries: [] };
}

export function generateIpAclConf(config: IpAclConfig): string {
  const validated = validateIpAclConfig(config);
  const metaB64 = Buffer.from(JSON.stringify(validated), 'utf8').toString('base64');

  const lines: string[] = [
    '# Managed by ProFTPD UI — IP 黑白名单配置（请通过 Web 面板修改）',
    `# 更新时间: ${new Date().toISOString()}`,
    `${META_PREFIX} ${metaB64}`,
  ];

  const activeEntries = validated.entries.filter((e) => e.enabled);

  if (validated.mode === 'disabled' || activeEntries.length === 0) {
    lines.push('# 当前状态：无生效的 IP 限制规则');
    return `${lines.join('\n')}\n`;
  }

  lines.push('');
  lines.push('<Limit LOGIN>');
  if (validated.mode === 'whitelist') {
    lines.push('    Order allow,deny');
    for (const entry of validated.entries) {
      if (!entry.enabled) {
        lines.push(`    # [已停用] Allow from ${entry.target}${entry.note ? ` (${entry.note})` : ''}`);
        continue;
      }
      if (entry.note) lines.push(`    # ${entry.note}`);
      lines.push(`    Allow from ${entry.target}`);
    }
    lines.push('    DenyAll');
  } else {
    lines.push('    Order deny,allow');
    for (const entry of validated.entries) {
      if (!entry.enabled) {
        lines.push(`    # [已停用] Deny from ${entry.target}${entry.note ? ` (${entry.note})` : ''}`);
        continue;
      }
      if (entry.note) lines.push(`    # ${entry.note}`);
      lines.push(`    Deny from ${entry.target}`);
    }
    lines.push('    AllowAll');
  }
  lines.push('</Limit>');

  return `${lines.join('\n')}\n`;
}
