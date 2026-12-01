export interface StructuredProftpdConfig {
  disableIPv6: boolean;
  defaultRootHome: boolean;
  allowOverwrite: boolean;
  windowsEncoding: boolean;
  useEncoding: string;
  passivePortStart: number | null;
  passivePortEnd: number | null;
  maxClients: number | null;
  umask: string;
  requireValidShell: boolean;
}

function parseOnOff(val: string | undefined, fallback: boolean): boolean {
  if (!val) return fallback;
  const lower = val.trim().toLowerCase();
  if (lower === 'on' || lower === 'true' || lower === 'yes') return true;
  if (lower === 'off' || lower === 'false' || lower === 'no') return false;
  return fallback;
}

export function parseCustomConf(raw: string): StructuredProftpdConfig {
  const lines = raw.split(/\r?\n/);

  let useIPv6 = false;
  let defaultRootHome = true;
  let allowOverwrite = true;
  let requireValidShell = false;
  let umask = '002 002';
  let passivePortStart: number | null = null;
  let passivePortEnd: number | null = null;
  let maxClients: number | null = null;
  let langEngine = false;
  let useEncoding = 'utf-8 gbk';
  let hasUseEncoding = false;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;

    const match = line.match(/^(\S+)\s+(.+)$/);
    if (!match) continue;

    const directive = match[1].toLowerCase();
    const value = match[2].trim();

    switch (directive) {
      case 'useipv6':
        useIPv6 = parseOnOff(value, false);
        break;
      case 'defaultroot':
        defaultRootHome = value === '~' || value.startsWith('~ ');
        break;
      case 'allowoverwrite':
        allowOverwrite = parseOnOff(value, true);
        break;
      case 'requirevalidshell':
        requireValidShell = parseOnOff(value, false);
        break;
      case 'umask':
        umask = value;
        break;
      case 'passiveports': {
        const parts = value.split(/\s+/);
        const start = Number(parts[0]);
        const end = Number(parts[1]);
        if (Number.isInteger(start) && Number.isInteger(end)) {
          passivePortStart = start;
          passivePortEnd = end;
        }
        break;
      }
      case 'maxclients': {
        const num = Number(value.split(/\s+/)[0]);
        if (Number.isInteger(num) && num > 0) {
          maxClients = num;
        }
        break;
      }
      case 'langengine':
        langEngine = parseOnOff(value, false);
        break;
      case 'useencoding':
        hasUseEncoding = true;
        useEncoding = value;
        break;
    }
  }

  return {
    disableIPv6: !useIPv6,
    defaultRootHome,
    allowOverwrite,
    windowsEncoding: langEngine && hasUseEncoding,
    useEncoding,
    passivePortStart,
    passivePortEnd,
    maxClients,
    umask,
    requireValidShell,
  };
}

function upsertDirective(lines: string[], directive: string, newLine: string | null): string[] {
  const regex = new RegExp(`^\\s*${directive}\\b`, 'i');
  let replaced = false;
  const out: string[] = [];

  for (const line of lines) {
    if (!line.trim().startsWith('#') && regex.test(line)) {
      if (!replaced && newLine !== null) {
        out.push(newLine);
        replaced = true;
      }
      // Drop duplicate or removed directives
      continue;
    }
    out.push(line);
  }

  if (!replaced && newLine !== null) {
    // Insert near the top (before <IfModule> blocks if any)
    const blockIdx = out.findIndex((l) => l.trim().startsWith('<'));
    if (blockIdx >= 0) {
      out.splice(blockIdx, 0, newLine);
    } else {
      out.push(newLine);
    }
  }

  return out;
}

function upsertLangBlock(raw: string, enabled: boolean, encoding: string): string {
  const langBlockRegex = /<IfModule\s+mod_lang\.c>[\s\S]*?<\/IfModule>/i;
  const cleanEncoding = (encoding || 'utf-8 gbk').trim();
  const blockContent = `<IfModule mod_lang.c>\n    LangEngine on\n    UseEncoding ${cleanEncoding}\n</IfModule>`;

  if (langBlockRegex.test(raw)) {
    if (enabled) {
      return raw.replace(langBlockRegex, blockContent);
    }
    return raw.replace(langBlockRegex, '').replace(/\n{3,}/g, '\n\n');
  }

  if (!enabled) return raw;
  const trimmed = raw.trimEnd();
  return trimmed ? `${trimmed}\n\n${blockContent}\n` : `${blockContent}\n`;
}

export function applyStructuredToRaw(
  existingRaw: string,
  config: StructuredProftpdConfig
): string {
  // Validate inputs
  if (config.passivePortStart !== null || config.passivePortEnd !== null) {
    const start = Number(config.passivePortStart);
    const end = Number(config.passivePortEnd);
    if (
      !Number.isInteger(start) ||
      !Number.isInteger(end) ||
      start < 1024 ||
      end > 65535 ||
      start >= end
    ) {
      throw new Error('被动模式端口段无效：请填写 1024–65535 之间且起始端口小于结束端口的整数');
    }
  }

  if (config.maxClients !== null) {
    const max = Number(config.maxClients);
    if (!Number.isInteger(max) || max < 1 || max > 10000) {
      throw new Error('最大连接数必须为 1–10000 之间的整数');
    }
  }

  if (config.umask && !/^[0-7]{3,4}(\s+[0-7]{3,4})?$/.test(config.umask.trim())) {
    throw new Error('Umask 格式无效（例如：002 002）');
  }

  let lines = existingRaw.replace(/\r\n/g, '\n').split('\n');

  lines = upsertDirective(lines, 'UseIPv6', `UseIPv6 ${config.disableIPv6 ? 'off' : 'on'}`);
  lines = upsertDirective(
    lines,
    'DefaultRoot',
    config.defaultRootHome ? 'DefaultRoot ~' : null
  );
  lines = upsertDirective(
    lines,
    'RequireValidShell',
    `RequireValidShell ${config.requireValidShell ? 'on' : 'off'}`
  );
  lines = upsertDirective(
    lines,
    'AllowOverwrite',
    `AllowOverwrite ${config.allowOverwrite ? 'on' : 'off'}`
  );
  lines = upsertDirective(
    lines,
    'Umask',
    config.umask.trim() ? `Umask ${config.umask.trim()}` : null
  );
  lines = upsertDirective(
    lines,
    'PassivePorts',
    config.passivePortStart !== null && config.passivePortEnd !== null
      ? `PassivePorts ${config.passivePortStart} ${config.passivePortEnd}`
      : null
  );
  lines = upsertDirective(
    lines,
    'MaxClients',
    config.maxClients !== null ? `MaxClients ${config.maxClients}` : null
  );

  let nextRaw = lines.join('\n').replace(/\n{3,}/g, '\n\n');
  nextRaw = upsertLangBlock(nextRaw, config.windowsEncoding, config.useEncoding);

  return `${nextRaw.trimEnd()}\n`;
}
