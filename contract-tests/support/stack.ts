import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '../..');
const DB = {
  host: process.env.PGHOST ?? '127.0.0.1',
  port: process.env.PGPORT ?? '5432',
  user: process.env.PGUSER ?? 'checkout',
  password: process.env.PGPASSWORD ?? 'checkout',
  database: process.env.CONTRACT_DATABASE ?? 'checkout_contract',
};

export const PORTS = { legacy: 18000, service: 13000, stripe: 12999 };
export const DATABASE_URL = `postgres://${DB.user}:${DB.password}@${DB.host}:${DB.port}/${DB.database}`;

const children: ChildProcess[] = [];

/** Starts both versions against one freshly seeded database and one Stripe stub. */
export async function startStack(): Promise<void> {
  const legacyEnv = {
    ...process.env,
    APP_ENV: 'testing',
    APP_KEY: 'base64:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    APP_DEBUG: 'false',
    LOG_CHANNEL: 'stderr',
    DB_CONNECTION: 'pgsql',
    DB_HOST: DB.host,
    DB_PORT: DB.port,
    DB_USERNAME: DB.user,
    DB_PASSWORD: DB.password,
    DB_DATABASE: DB.database,
    CACHE_STORE: 'array',
    SESSION_DRIVER: 'array',
    STRIPE_SECRET_KEY: 'sk_test_stub',
    STRIPE_API_BASE: `http://127.0.0.1:${PORTS.stripe}`,
    PHP_CLI_SERVER_WORKERS: '8',
  };
  const legacy = path.join(ROOT, 'legacy');
  execFileSync('php', ['artisan', 'migrate:fresh', '--seed', '--force', '--no-interaction'], { cwd: legacy, env: legacyEnv });

  execFileSync('node', ['checkout-service/dist/database/migrate.js'], { cwd: ROOT, env: { ...process.env, DATABASE_URL } });

  run('node', ['tools/stripe-stub/dist/main.js'], ROOT, { ...process.env, PORT: String(PORTS.stripe) });
  const router = '../vendor/laravel/framework/src/Illuminate/Foundation/resources/server.php';
  run('php', ['-S', `127.0.0.1:${PORTS.legacy}`, router], path.join(legacy, 'public'), legacyEnv);
  run('node', ['checkout-service/dist/main.js'], ROOT, {
    ...process.env,
    PORT: String(PORTS.service),
    DATABASE_URL,
    STRIPE_SECRET_KEY: 'sk_test_stub',
    STRIPE_API_BASE: `http://127.0.0.1:${PORTS.stripe}`,
    RECOVERY_DELAY_SECONDS: '3',
    RECOVERY_INTERVAL_MS: '500',
  });

  await Promise.all([
    ready(`http://127.0.0.1:${PORTS.stripe}/stub/charges`),
    ready(`http://127.0.0.1:${PORTS.legacy}/up`),
    ready(`http://127.0.0.1:${PORTS.service}/healthz`),
  ]);
}

export function stopStack(): void {
  for (const child of children) {
    // The PHP server forks workers, so stop the whole process group.
    if (child.pid && child.exitCode === null) process.kill(-child.pid, 'SIGTERM');
  }
}

function run(command: string, args: string[], cwd: string, env: NodeJS.ProcessEnv): void {
  const output = process.env.DEBUG_STACK ? 'inherit' : 'ignore';
  children.push(spawn(command, args, { cwd, env, detached: true, stdio: ['ignore', output, output] }));
}

async function ready(url: string): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await fetch(url).then((r) => r.ok, () => false)) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`${url} did not start; set DEBUG_STACK=1 to see its output`);
}
