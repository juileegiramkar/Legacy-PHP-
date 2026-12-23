import { Cache } from '../src/cache/cache.service';
import { loadConfig } from '../src/config';

describe('Cache', () => {
  it('falls back to the loader when Redis cannot be reached', async () => {
    const cache = new Cache(loadConfig({ REDIS_URL: 'redis://127.0.0.1:1' }));
    const load = jest.fn(async (ids: number[]) => new Map(ids.map((id) => [id, `product ${id}`])));
    try {
      expect(await cache.getMany('product', [1, 2], load)).toEqual(new Map([[1, 'product 1'], [2, 'product 2']]));
      expect(await cache.getMany('product', [1], load)).toEqual(new Map([[1, 'product 1']]));
      expect(load).toHaveBeenCalledTimes(2);
    } finally {
      cache.onModuleDestroy();
    }
  });

  it('is off when its lifetime is 0', async () => {
    const cache = new Cache(loadConfig({ CATALOG_CACHE_SECONDS: '0' }));
    expect(await cache.get('tax', 'CA', async () => ({ standard: 7250 }))).toEqual({ standard: 7250 });
    expect(await cache.get('tax', 'ZZ', async () => null)).toBeNull();
  });
});
