import { migrateService, resetDatabase, startServers } from '@checkout/stack';

export const DATABASE = process.env.CONTRACT_DATABASE ?? 'checkout_contract';
export const BASE_PORT = 18000;

export default async function setup(): Promise<void> {
  resetDatabase(DATABASE);
  migrateService(DATABASE);
  globalThis.__stack = await startServers({
    database: DATABASE,
    basePort: BASE_PORT,
    redisUrl: process.env.CONTRACT_REDIS_URL ?? 'redis://127.0.0.1:6379/2',
    serviceEnv: { RECOVERY_DELAY_SECONDS: '3', RECOVERY_INTERVAL_MS: '500' },
  });
}
