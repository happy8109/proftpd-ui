import type { AppSettings, HostDriver } from '../types.js';
import { LocalDriver } from './local-driver.js';
import { SshDriver } from './ssh-driver.js';

export function createDriver(settings: AppSettings): HostDriver {
  if (settings.mode === 'local') {
    return new LocalDriver(settings.paths, settings.ssh.sudoPassword);
  }
  return new SshDriver(settings.ssh, settings.paths);
}
