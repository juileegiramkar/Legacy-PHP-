import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '../../..');

export interface StackOptions {
  database: string;
  /**
   * The servers listen on basePort … basePort + 3. Keep it below 32768: Linux
   * uses higher ports for outgoing connections, and holds them for a while.
   */
  basePort: number;
  /** Load the 500k-row trading history as well as the fixed catalogue. */
  history?: boolean;
  phpWorkers?: number;
  /** Have the Stripe stub report payments through the gateway as webhooks too. */
  webhooks?: boolean;
  /** How long the Stripe stub takes to answer. At once, unless set. */
  stripeLatencyMs?: number;
  /** Extra settings for the service. */
  serviceEnv?: Record<string, string>;
  redisUrl?: string;
}

/** What the service in this stack expects webhooks to be signed with. */
export const WEBHOOK_SECRET = 'whsec_stub';

export interface Stack {
  urls: Record<'legacy' | 'service' | 'stripe' | 'gateway', string>;
  databaseUrl: string;
  redisUrl: string;
  stop(): void;
}

const pg = {
  host: process.env.PGHOST ?? '127.0.0.1',
  port: process.env.PGPORT ?? '5432',
  user: process.env.PGUSER ?? 'checkout',
  password: process.env.PGPASSWORD ?? 'checkout',
};

function legacyEnv(database: string, stripeUrl: string): NodeJS.ProcessEnv {
  return {
    ...process.env,
    APP_ENV: 'testing',
    APP_KEY: 'base64:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    APP_DEBUG: 'false',
    LOG_CHANNEL: 'stderr',
    DB_CONNECTION: 'pgsql',
    DB_HOST: pg.host,
    DB_PORT: pg.port,
    DB_USERNAME: pg.user,
    DB_PASSWORD: pg.password,
    DB_DATABASE: database,
    CACHE_STORE: 'array',
    SESSION_DRIVER: 'array',
    STRIPE_SECRET_KEY: 'sk_test_stub',
    STRIPE_API_BASE: stripeUrl,
  };
}

export const databaseUrl = (database: string) => `postgres://${pg.user}:${pg.password}@${pg.host}:${pg.port}/${database}`;

/** Rebuilds the database with Laravel's migrations and seeders. Everything in it is lost. */
export function resetDatabase(database: string, history = false): void {
  execFileSync('php', ['artisan', 'migrate:fresh', '--seed', '--force', '--no-interaction'], {
    cwd: path.join(ROOT, 'legacy'),
    env: { ...legacyEnv(database, ''), ...(history && { SEED_HISTORY: '1' }) },
  });
}

/** Applies the service's migrations. `only` limits them to files with that prefix. */
export function migrateService(database: string, only?: string): void {
  execFileSync('node', ['checkout-service/dist/database/migrate.js', ...(only ? [only] : [])], {
    cwd: ROOT,
    env: { ...process.env, DATABASE_URL: databaseUrl(database) },
  });
}

/** Starts PHP, the service, the gateway and the Stripe stub on one database. */
export async function startServers(options: StackOptions): Promise<Stack> {
  const { database, basePort } = options;
  const redisUrl = options.redisUrl ?? process.env.REDIS_URL ?? 'redis://127.0.0.1:6379/1';
  const url = (offset: number) => `http://127.0.0.1:${basePort + offset}`;
  const urls = { gateway: url(0), legacy: url(1), service: url(2), stripe: url(3) };
  const children: ChildProcess[] = [];
  let errors = '';

  const run = (command: string, args: string[], cwd: string, env: NodeJS.ProcessEnv) => {
    const output = process.env.DEBUG_STACK ? 'inherit' : 'ignore';
    // PHP logs every request to stderr, so only the Node servers' is worth keeping.
    const errorOutput = output === 'ignore' && command === 'node' ? 'pipe' : output;
    const child = spawn(command, args, { cwd, env, detached: true, stdio: ['ignore', output, errorOutput] });
    child.stderr?.on('data', (chunk) => (errors = (errors + chunk).slice(-2000)));
    children.push(child);
  };
  const stop = () => {
    for (const child of children) {
      // PHP forks its workers, so stop each server's whole process group.
      if (child.pid && child.exitCode === null) process.kill(-child.pid, 'SIGTERM');
    }
  };

  run('node', ['tools/stripe-stub/dist/main.js'], ROOT, {
    ...process.env,
    PORT: String(basePort + 3),
    STUB_LATENCY_MS: String(options.stripeLatencyMs ?? 0),
    ...(options.webhooks && { WEBHOOK_URL: `${urls.gateway}/api/webhooks/stripe`, WEBHOOK_SECRET }),
  });
  run(
    'php',
    ['-S', `127.0.0.1:${basePort + 1}`, '../vendor/laravel/framework/src/Illuminate/Foundation/resources/server.php'],
    path.join(ROOT, 'legacy/public'),
    { ...legacyEnv(database, urls.stripe), PHP_CLI_SERVER_WORKERS: String(options.phpWorkers ?? 8) },
  );
  run('node', ['checkout-service/dist/main.js'], ROOT, {
    ...process.env,
    PORT: String(basePort + 2),
    DATABASE_URL: databaseUrl(database),
    REDIS_URL: redisUrl,
    STRIPE_SECRET_KEY: 'sk_test_stub',
    STRIPE_API_BASE: urls.stripe,
    STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET,
    ...options.serviceEnv,
  });
  run('node', ['gateway/dist/main.js'], ROOT, {
    ...process.env,
    PORT: String(basePort),
    REDIS_URL: redisUrl,
    LEGACY_URL: urls.legacy,
    SERVICE_URL: urls.service,
  });

  try {
    await Promise.all([
      ready(`${urls.stripe}/stub/charges`),
      ready(`${urls.legacy}/up`),
      ready(`${urls.service}/healthz`),
      ready(`${urls.gateway}/healthz`),
    ]);
  } catch (error) {
    stop();
    throw new Error(`${(error as Error).message}\n${errors}`);
  }
  return { urls, databaseUrl: databaseUrl(database), redisUrl, stop };
}

async function ready(url: string): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await fetch(url).then((response) => response.ok, () => false)) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`${url} did not start; set DEBUG_STACK=1 to see its output`);
}
