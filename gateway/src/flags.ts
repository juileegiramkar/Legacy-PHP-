import type { Redis } from 'ioredis';
import { ENDPOINTS, type Endpoint } from './routes';

const KEY = 'gateway:flags';

/** Percentage of traffic, per endpoint, that goes to the new service. */
export type Flags = Record<Endpoint, number>;

export const allLegacy = (): Flags => Object.fromEntries(ENDPOINTS.map((e) => [e, 0])) as Flags;

export async function readFlags(redis: Redis): Promise<Flags> {
  const stored = await redis.hgetall(KEY);
  const flags = allLegacy();
  for (const endpoint of ENDPOINTS) {
    const percent = Number(stored[endpoint] ?? 0);
    if (Number.isInteger(percent) && percent >= 0 && percent <= 100) flags[endpoint] = percent;
  }
  return flags;
}

export async function writeFlag(redis: Redis, endpoint: Endpoint, percent: number): Promise<void> {
  if (!Number.isInteger(percent) || percent < 0 || percent > 100) {
    throw new Error('percent must be a whole number from 0 to 100');
  }
  await redis.hset(KEY, endpoint, percent);
}

/**
 * Keeps a local copy of the flags so routing never waits on Redis. If Redis
 * goes away the last known flags stay in force.
 */
export class FlagCache {
  private flags = allLegacy();
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly redis: Redis,
    private readonly refreshMs = 1000,
  ) {}

  async start(): Promise<void> {
    await this.refresh();
    this.timer = setInterval(() => void this.refresh(), this.refreshMs);
    this.timer.unref();
  }

  stop(): void {
    clearInterval(this.timer);
  }

  async refresh(): Promise<void> {
    try {
      this.flags = await readFlags(this.redis);
    } catch (error) {
      console.error('flags: refresh failed, keeping the last known values:', (error as Error).message);
    }
  }

  percent(endpoint: Endpoint): number {
    return this.flags[endpoint];
  }
}
