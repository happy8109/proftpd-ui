import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../../..');
const ROOT_ENV_PATH = path.join(ROOT_DIR, '.env');
const ROOT_ENV_EXAMPLE_PATH = path.join(ROOT_DIR, '.env.example');

/**
 * Lightweight zero-dependency .env loader.
 * Auto-creates .env from .env.example on first run if missing.
 * Existing process.env values (e.g. from systemd or CLI) take precedence.
 */
function loadDotEnv(envPath: string): void {
  if (!fs.existsSync(envPath)) {
    const exampleCandidate = path.join(path.dirname(envPath), '.env.example');
    const sourceExample = fs.existsSync(exampleCandidate)
      ? exampleCandidate
      : ROOT_ENV_EXAMPLE_PATH;

    if (fs.existsSync(sourceExample)) {
      fs.copyFileSync(sourceExample, envPath);
      console.log(`Created default config file: ${envPath}`);
    } else {
      return;
    }
  }

  const content = fs.readFileSync(envPath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) continue;

    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();

    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }

    if (process.env[key] === undefined) {
      process.env[key] = val;
    }
  }
}

loadDotEnv(process.env.PROFTPD_UI_ENV_FILE || ROOT_ENV_PATH);
