import { Redis } from 'ioredis';
import { FlagCache } from './flags';
import { Router } from './router';
import { createGateway } from './server';

async function main() {
  const redis = new Redis(process.env.REDIS_URL ?? 'redis://127.0.0.1:6379', { maxRetriesPerRequest: 1 });
  redis.on('error', (error) => console.error('redis:', error.message));

  const flags = new FlagCache(redis);
  await flags.start();

  const port = Number(process.env.PORT ?? 8080);
  createGateway({
    router: new Router(flags, redis),
    backends: {
      legacy: process.env.LEGACY_URL ?? 'http://127.0.0.1:8000',
      service: process.env.SERVICE_URL ?? 'http://127.0.0.1:3000',
    },
  }).listen(port, () => console.log(`gateway listening on ${port}`));
}

void main();
