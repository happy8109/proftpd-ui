import type { AppSettings, HostDriver } from '../types.js';
import { SshDriver } from './ssh-driver.js';

export function createDriver(settings: AppSettings): HostDriver {
  return new SshDriver(settings.ssh, settings.paths);
}
