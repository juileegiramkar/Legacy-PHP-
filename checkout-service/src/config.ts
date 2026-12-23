export interface Config {
  port: number;
  databaseUrl: string;
  databasePoolSize: number;
}

export const CONFIG = Symbol('CONFIG');

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return {
    port: Number(env.PORT ?? 3000),
    databaseUrl: env.DATABASE_URL ?? 'postgres://checkout:checkout@127.0.0.1:5432/checkout',
    databasePoolSize: Number(env.DATABASE_POOL_SIZE ?? 20),
  };
}
