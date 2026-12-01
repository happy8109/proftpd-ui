import path from 'node:path';

/**
 * Safely quote an argument for POSIX sh / bash single-quoted string.
 */
export function shellEscape(arg: string): string {
  return `'${arg.replace(/'/g, `'\\''`)}'`;
}

/**
 * Normalize a POSIX path and ensure it stays within one of the allowed root directories.
 */
export function normalizeAndValidatePath(targetPath: string, allowedRoots: string[]): string {
  if (!targetPath || typeof targetPath !== 'string') {
    throw new Error('路径不能为空');
  }
  if (targetPath.includes('\0')) {
    throw new Error('路径包含非法字符');
  }

  const normalized = path.posix.normalize(targetPath);
  if (!normalized.startsWith('/')) {
    throw new Error('必须使用绝对路径');
  }

  const normalizedRoots = allowedRoots
    .map((r) => path.posix.normalize(r.trim()).replace(/\/+$/, '') || '/')
    .filter(Boolean);

  if (normalizedRoots.length === 0) {
    throw new Error('未配置允许管理的根目录白名单，请先在设置页配置');
  }

  const cleanTarget = normalized === '/' ? '/' : normalized.replace(/\/+$/, '');

  const isAllowed = normalizedRoots.some((root) => {
    if (root === '/') return true;
    return cleanTarget === root || cleanTarget.startsWith(`${root}/`);
  });

  if (!isAllowed) {
    throw new Error(`路径不在允许管理的根目录范围内: ${cleanTarget}`);
  }

  return cleanTarget;
}
