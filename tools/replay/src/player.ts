import { randomUUID } from 'node:crypto';
import http from 'node:http';
import type { Session } from './traffic';

export type Operation = 'cart' | 'quote' | 'checkout';

export interface Sample {
  operation: Operation;
  ms: number;
  servedBy: string;
}

export interface Outcome {
  cartId: string;
  /** Order ids returned for this cart. One is a success; anything else is a failure. */
  orders: Set<string>;
  quotedTotal?: string;
  orderTotal?: string;
  problems: string[];
}

interface Reply {
  status: number;
  // The contract tests check the shape of each body.
  body: any;
}

export class Player {
  readonly samples: Sample[] = [];
  readonly outcomes: Outcome[] = [];
  private readonly agent = new http.Agent({ keepAlive: true });

  constructor(private readonly baseUrl: string) {}

  /** Plays the sessions with a fixed number of shoppers, each starting the next as it finishes one. */
  async play(sessions: Session[], shoppers: number, onSession?: (index: number) => Promise<void> | void): Promise<void> {
    let next = 0;
    const shopper = async () => {
      while (next < sessions.length) {
        const index = next++;
        await onSession?.(index);
        this.outcomes.push(await this.playSession(sessions[index]!));
      }
    };
    await Promise.all(Array.from({ length: shoppers }, shopper));
  }

  close(): void {
    this.agent.destroy();
  }

  private async playSession(session: Session): Promise<Outcome> {
    const outcome: Outcome = { cartId: '', orders: new Set(), problems: [] };
    const expectStatus = (reply: Reply, ...allowed: number[]) => {
      if (!allowed.includes(reply.status)) outcome.problems.push(`${reply.status}: ${JSON.stringify(reply.body)}`);
      return reply;
    };

    const cart = expectStatus(await this.send('cart', 'POST', '/api/carts'), 201);
    outcome.cartId = cart.body.id;
    const path = `/api/carts/${outcome.cartId}`;
    for (const [product_id, quantity] of session.items) {
      expectStatus(await this.send('cart', 'POST', `${path}/items`, { product_id, quantity }), 201);
    }
    if (session.coupon) expectStatus(await this.send('cart', 'POST', `${path}/coupon`, { code: session.coupon }), 200);
    for (let i = 0; i < session.quotes; i++) {
      const quote = await this.send('quote', 'GET', `/api/checkout/${outcome.cartId}/quote?state=${session.state}`);
      outcome.quotedTotal = expectStatus(quote, 200).body.total;
    }

    const checkout = async (key: string, payment_method: string, ...allowed: number[]) => {
      const body = { cart_id: outcome.cartId, email: 'shopper@example.com', state: session.state, payment_method };
      const reply = expectStatus(await this.send('checkout', 'POST', '/api/checkout', body, key), ...allowed);
      if (reply.status === 201) {
        outcome.orders.add(reply.body.id);
        outcome.orderTotal = reply.body.total;
      }
    };
    if (session.declinedFirst) await checkout(randomUUID(), 'pm_card_visa_chargeDeclined', 402);
    const key = randomUUID();
    if (session.retry === 'overlapping') {
      await Promise.all([1, 2, 3].map(() => checkout(key, 'pm_card_visa', 201, 409)));
    } else {
      await checkout(key, 'pm_card_visa', 201);
      // PHP answers a repeat with 409, the service with the same order again.
      if (session.retry === 'after') await checkout(key, 'pm_card_visa', 201, 409);
    }
    return outcome;
  }

  private send(operation: Operation, method: string, path: string, body?: unknown, key?: string): Promise<Reply> {
    return new Promise((resolve, reject) => {
      const started = performance.now();
      const payload = body === undefined ? undefined : JSON.stringify(body);
      const request = http.request(
        this.baseUrl + path,
        {
          method,
          agent: this.agent,
          headers: {
            accept: 'application/json',
            ...(payload && { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) }),
            ...(key && { 'idempotency-key': key }),
          },
        },
        (response) => {
          let text = '';
          response.setEncoding('utf8');
          response.on('data', (chunk) => (text += chunk));
          response.on('error', reject);
          response.on('end', () => {
            this.samples.push({
              operation,
              ms: performance.now() - started,
              servedBy: String(response.headers['x-served-by']),
            });
            let parsed: unknown = text;
            try {
              parsed = JSON.parse(text);
            } catch {
              // Kept as text so it shows up in the problem report.
            }
            resolve({ status: response.statusCode ?? 0, body: parsed ?? {} });
          });
        },
      );
      request.on('error', reject);
      request.end(payload);
    });
  }
}

export function percentile(values: number[], p: number): number {
  if (values.length === 0) return NaN;
  const sorted = values.toSorted((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)]!;
}
