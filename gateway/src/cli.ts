import { Redis } from 'ioredis';
import { readFlags, writeFlag } from './flags';
import { ENDPOINTS, type Endpoint } from './routes';

/**
 *   npm run flag                       show every flag
 *   npm run flag checkout.quote 25     send 25% of quotes to the service
 *   npm run flag all 0                 send everything back to PHP
 */
async function main([name, percent]: string[]) {
  const redis = new Redis(process.env.REDIS_URL ?? 'redis://127.0.0.1:6379');
  try {
    if (name !== undefined) {
      if (name !== 'all' && !ENDPOINTS.includes(name as Endpoint)) {
        throw new Error(`unknown endpoint "${name}". Use all or one of: ${ENDPOINTS.join(', ')}`);
      }
      if (percent === undefined) throw new Error('give a percentage from 0 to 100');
      for (const endpoint of name === 'all' ? ENDPOINTS : [name as Endpoint]) {
        await writeFlag(redis, endpoint, Number(percent));
      }
    }
    console.table(await readFlags(redis));
  } finally {
    redis.disconnect();
  }
}

main(process.argv.slice(2)).catch((error: Error) => {
  console.error(error.message);
  process.exitCode = 1;
});
