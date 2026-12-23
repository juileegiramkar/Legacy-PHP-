import { Redis } from 'ioredis';
import { Pool } from 'pg';
import { createDemo } from './server';

const { env } = process;
const port = Number(env.PORT ?? 8081);
const stripe = env.STRIPE_API_BASE;

createDemo({
  gatewayUrl: env.GATEWAY_URL ?? 'http://127.0.0.1:8080',
  stripeStubUrl: stripe && !stripe.includes('api.stripe.com') ? stripe : undefined,
  redis: new Redis(env.REDIS_URL ?? 'redis://127.0.0.1:6379'),
  db: new Pool({ connectionString: env.DATABASE_URL ?? 'postgres://checkout:checkout@127.0.0.1:5432/checkout', max: 4 }),
}).listen(port, () => console.log(`demo on http://localhost:${port}`));
