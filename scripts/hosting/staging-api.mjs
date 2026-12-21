// Optional TestFlight origin. Private Unix socket only. Never read the development .env.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync, lstatSync, unlinkSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const state = join(homedir(), 'Library/Application Support/DressIt');
export const socketPath = join(state, 'staging.sock');

function keychain(account) {
  return execFileSync('/usr/bin/security', ['find-generic-password', '-s', 'dressit-staging', '-a', account, '-w'],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
}

// Mac access tokens and image URLs have independent keys. Refresh tokens live in
// the same database, so the app can renew a session after a change of origin.
function signingKey(name) {
  const path = join(state, 'staging-' + name);
  try {
    writeFileSync(path, randomBytes(48).toString('base64url'), { flag: 'wx', mode: 0o600 });
  } catch (e) {
    if (e.code !== 'EEXIST') throw e;
  }
  return readFileSync(path, 'utf8').trim();
}

export function stagingSettings() {
  const json = readFileSync(new URL('../../infra/cloudflare/wrangler.jsonc', import.meta.url), 'utf8');
  const vars = JSON.parse(json.replace(/^\s*\/\/.*$/gm, '')).env.staging.vars;
  if (vars.API_PUBLIC_URL !== 'https://dressit-api-staging.anewportd.workers.dev' ||
      vars.NODE_ENV !== 'production' || vars.S3_BUCKET !== 'dressit-images-staging' || vars.STORAGE_DRIVER !== 's3' ||
      !vars.BILLING_ENFORCED || !Number(vars.CATALOG_MONTHLY_BUDGET_CENTS) || !Number(vars.S3_MAX_BYTES)) {
    throw Error('Invalid staging configuration');
  }
  return { ...vars, LOG_LEVEL: 'warn', VISION_SERVICE_URL: 'http://127.0.0.1:8001', IMAGEGEN_MLX_URL: 'http://127.0.0.1:8189' };
}

if (import.meta.main) {
  process.umask(0o077);
  const { buildApp } = await import('../../services/api/src/app.ts');
  const { loadConfig } = await import('../../services/api/src/config.ts');
  const DATABASE_URL = keychain('neon-db-dressit-app');
  const db = new URL(DATABASE_URL);
  if (!db.hostname.endsWith('.neon.tech') || db.username !== 'dressit_app' || db.pathname !== '/dressit') throw Error('Expected staging application role');
  const cfg = loadConfig({
    ...stagingSettings(), DATABASE_URL,
    JWT_SECRET: signingKey('jwt'), IMAGE_URL_SECRET: signingKey('image'),
    S3_ACCESS_KEY_ID: keychain('r2-access-key-id'), S3_SECRET_ACCESS_KEY: keychain('r2-secret-access-key'),
  });
  const { app, close } = await buildApp({ cfg, inlineWorker: true, skipRecovery: true });
  const stale = lstatSync(socketPath, { throwIfNoEntry: false });
  if (stale) {
    if (!stale.isSocket() || stale.uid !== process.getuid()) throw Error('Unexpected socket owner or type');
    unlinkSync(socketPath);
  }
  await app.listen({ path: socketPath });
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => close().then(() => process.exit(0)));
}
