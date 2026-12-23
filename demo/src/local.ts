import { migrateService, resetDatabase, startServers } from '@checkout/stack';
import { Redis } from 'ioredis';
import { Pool } from 'pg';
import { createDemo } from './server';

/** Runs the whole demo without Docker, on a database of its own. */
async function main() {
  const database = process.env.DEMO_DATABASE ?? 'checkout_demo';
  const port = Number(process.env.PORT ?? 8081);
  resetDatabase(database);
  migrateService(database);
  const stack = await startServers({
    database,
    basePort: 8090,
    webhooks: true,
    stripeLatencyMs: 400,
    redisUrl: 'redis://127.0.0.1:6379/4',
  });
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.on(signal, () => {
      stack.stop();
      process.exit();
    });
  }
  createDemo({
    gatewayUrl: stack.urls.gateway,
    stripeStubUrl: stack.urls.stripe,
    redis: new Redis(stack.redisUrl),
    db: new Pool({ connectionString: stack.databaseUrl, max: 4 }),
  }).listen(port, '127.0.0.1', () => console.log(`demo on http://localhost:${port}`));
}

void main();
