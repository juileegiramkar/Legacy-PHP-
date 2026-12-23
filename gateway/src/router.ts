import { createHash, randomUUID } from 'node:crypto';
import type { Redis } from 'ioredis';
import type { FlagCache } from './flags';
import type { Endpoint, RouteMatch } from './routes';

export type Backend = 'legacy' | 'service';

const PIN_SECONDS = 7 * 24 * 60 * 60;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export class PinUnavailableError extends Error {}

/**
 * Chooses a backend for a request. A cart id always hashes to the same bucket,
 * so a cart does not bounce between versions while a flag is part-way up.
 */
export class Router {
  constructor(
    private readonly flags: Pick<FlagCache, 'percent'>,
    private readonly redis: Pick<Redis, 'set' | 'get'>,
  ) {}

  async choose(route: RouteMatch | undefined, body: Buffer): Promise<Backend> {
    if (!route) return 'legacy';
    if (route.endpoint === 'webhooks.stripe') return 'service';
    if (route.endpoint !== 'checkout.create') return this.byFlag(route.endpoint, route.id);

    const cartId = cartIdFrom(body);
    const choice = this.byFlag(route.endpoint, cartId ?? '');
    return cartId ? this.pin(cartId, choice) : choice;
  }

  private byFlag(endpoint: Endpoint, key: string = randomUUID()): Backend {
    return bucket(key) < this.flags.percent(endpoint) ? 'service' : 'legacy';
  }

  /**
   * The first checkout attempt decides which version owns the cart's payment.
   * Every retry goes back to that version, even if the flag has moved since,
   * because only that version knows whether the card was already charged.
   */
  private async pin(cartId: string, choice: Backend): Promise<Backend> {
    const key = `gateway:checkout-pin:${cartId}`;
    try {
      const existing = await this.redis.set(key, choice, 'EX', PIN_SECONDS, 'NX', 'GET');
      return existing === 'legacy' || existing === 'service' ? existing : choice;
    } catch (error) {
      throw new PinUnavailableError((error as Error).message);
    }
  }
}

export function bucket(key: string): number {
  return createHash('sha1').update(key).digest().readUInt32BE(0) % 100;
}

function cartIdFrom(body: Buffer): string | undefined {
  try {
    const cartId: unknown = JSON.parse(body.toString('utf8'))?.cart_id;
    const id = typeof cartId === 'string' ? cartId.trim().toLowerCase() : '';
    return UUID.test(id) ? id : undefined;
  } catch {
    return undefined;
  }
}
