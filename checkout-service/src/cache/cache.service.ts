import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import { Redis } from 'ioredis';
import { CONFIG, type Config } from '../config';

const PREFIX = 'checkout:v1:';

/**
 * A read-through cache in Redis. It is only ever an optimisation: if Redis is
 * slow or down, every lookup is a miss and the loader's answer is used.
 */
@Injectable()
export class Cache implements OnModuleDestroy {
  private readonly redis: Redis | null;
  private readonly ttlSeconds: number;
  private lastWarning = 0;

  constructor(@Inject(CONFIG) config: Config) {
    this.ttlSeconds = config.catalogCacheSeconds;
    this.redis =
      this.ttlSeconds > 0
        ? new Redis(config.redisUrl, { enableOfflineQueue: false, commandTimeout: 100, maxRetriesPerRequest: 0 })
        : null;
    this.redis?.on('error', (error: Error) => this.warn(error));
  }

  /**
   * Looks up many keys at once and loads the missing ones together. Keys the
   * loader does not return are left out of the result and are not cached.
   */
  async getMany<K extends string | number, V>(
    kind: string,
    keys: K[],
    load: (missing: K[]) => Promise<Map<K, V>>,
  ): Promise<Map<K, V>> {
    if (!this.redis || keys.length === 0) return load(keys);
    const name = (key: K) => `${PREFIX}${kind}:${key}`;

    const cached = await this.redis.mget(keys.map(name)).catch((error: Error) => {
      this.warn(error);
      return keys.map(() => null);
    });
    const found = new Map<K, V>();
    const missing: K[] = [];
    keys.forEach((key, i) => {
      const value = cached[i];
      if (value) found.set(key, JSON.parse(value) as V);
      else missing.push(key);
    });
    if (missing.length === 0) return found;

    const loaded = await load(missing);
    const write = this.redis.pipeline();
    for (const [key, value] of loaded) {
      found.set(key, value);
      write.set(name(key), JSON.stringify(value), 'EX', this.ttlSeconds);
    }
    void write.exec().catch((error: Error) => this.warn(error));
    return found;
  }

  async get<V>(kind: string, key: string, load: () => Promise<V | null>): Promise<V | null> {
    const values = await this.getMany<string, V>(kind, [key], async () => {
      const value = await load();
      return new Map(value === null ? [] : [[key, value]]);
    });
    return values.get(key) ?? null;
  }

  onModuleDestroy(): void {
    this.redis?.disconnect();
  }

  /** At most one line every ten seconds, so an outage does not flood the log. */
  private warn(error: Error): void {
    if (Date.now() - this.lastWarning < 10_000) return;
    this.lastWarning = Date.now();
    console.error('cache unavailable, reading from PostgreSQL:', error.message);
  }
}
