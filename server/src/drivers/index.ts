import type { AppSettings, HostDriver } from '../types.js';
import { SshDriver } from './ssh-driver.js';

export function createDriver(settings: AppSettings): HostDriver {
  if (settings.mode === 'ssh') {
    return new SshDriver(settings.ssh, settings.paths);
  }
  throw new Error('本地同机部署驱动（LocalDriver）将在 M5 阶段启用，当前请使用远程 SSH 模式');
}
