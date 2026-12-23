export interface Config {
  port: number;
  databaseUrl: string;
  databasePoolSize: number;
  redisUrl: string;
  /** How long quotes may use a cached price, tax rate or coupon. 0 turns the cache off. */
  catalogCacheSeconds: number;
  stripeSecretKey: string;
  /** Only set to use the local stub. */
  stripeApiBase: string | undefined;
  /** Signing secret of the webhook endpoint (whsec_…). Without it, webhooks are refused. */
  stripeWebhookSecret: string | undefined;
  /** How long an unfinished checkout is left to its owner before recovery takes it. */
  recoveryDelaySeconds: number;
  recoveryIntervalMs: number;
}

export const CONFIG = Symbol('CONFIG');

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return {
    port: Number(env.PORT ?? 3000),
    databaseUrl: env.DATABASE_URL ?? 'postgres://checkout:checkout@127.0.0.1:5432/checkout',
    databasePoolSize: Number(env.DATABASE_POOL_SIZE ?? 20),
    redisUrl: env.REDIS_URL ?? 'redis://127.0.0.1:6379',
    catalogCacheSeconds: Number(env.CATALOG_CACHE_SECONDS ?? 60),
    stripeSecretKey: env.STRIPE_SECRET_KEY ?? '',
    stripeApiBase: env.STRIPE_API_BASE || undefined,
    stripeWebhookSecret: env.STRIPE_WEBHOOK_SECRET || undefined,
    recoveryDelaySeconds: Number(env.RECOVERY_DELAY_SECONDS ?? 60),
    recoveryIntervalMs: Number(env.RECOVERY_INTERVAL_MS ?? 15_000),
  };
}
