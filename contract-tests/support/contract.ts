import { createHmac, randomUUID } from 'node:crypto';
import { WEBHOOK_SECRET } from '@checkout/stack';
import { BASE_PORT } from './global-setup';

const PORTS = { legacy: BASE_PORT + 1, service: BASE_PORT + 2, stripe: BASE_PORT + 3 };

export interface Reply {
  status: number;
  // The point of these tests is to compare whatever comes back.
  body: any;
}

export type Send = (method: string, path: string, body?: unknown, headers?: Record<string, string>) => Promise<Reply>;
export type Version = 'legacy' | 'service';

export async function send(version: Version, ...[method, path, body, headers]: Parameters<Send>): Promise<Reply> {
  const response = await fetch(`http://127.0.0.1:${PORTS[version]}${path}`, {
    method,
    headers: { accept: 'application/json', 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}

/**
 * Runs a scenario on PHP, on the service, and with its requests alternating
 * between the two, then requires every reply to be the same. The alternating
 * runs are what makes it safe to move one endpoint at a time: each version has
 * to be able to continue what the other started.
 */
export async function expectSameContract(scenario: (send: Send) => Promise<unknown>): Promise<Reply[]> {
  const [legacy, service, phpFirst, serviceFirst] = await Promise.all([
    record(scenario, () => 'legacy'),
    record(scenario, () => 'service'),
    record(scenario, (i) => (i % 2 ? 'service' : 'legacy')),
    record(scenario, (i) => (i % 2 ? 'legacy' : 'service')),
  ]);
  const runs = {
    service,
    'PHP first, then alternating': phpFirst,
    'service first, then alternating': serviceFirst,
  };
  for (const [name, replies] of Object.entries(runs)) {
    expect({ run: name, replies: replies.map(normalise) }).toEqual({ run: name, replies: legacy.map(normalise) });
  }
  return legacy;
}

async function record(scenario: (send: Send) => Promise<unknown>, pick: (index: number) => Version): Promise<Reply[]> {
  const replies: Reply[] = [];
  await scenario(async (...request) => {
    const reply = await send(pick(replies.length), ...request);
    replies.push(reply);
    return reply;
  });
  return replies;
}

/** Hides the values that differ on every run: generated ids and timestamps. */
function normalise(reply: Reply): Reply {
  const text = JSON.stringify(reply.body, (key, value) => (key === 'id' && typeof value === 'number' ? '<id>' : value));
  return {
    status: reply.status,
    body: JSON.parse(
      text
        .replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, '<uuid>')
        .replace(/pi_stub_\d+/g, '<payment>')
        .replace(/"\d{4}-\d\d-\d\d \d\d:\d\d:\d\d"/g, '"<timestamp>"'),
    ),
  };
}

export async function cartWith(send: Send, items: [productId: number, quantity: number][], coupon?: string): Promise<string> {
  const { body } = await send('POST', '/api/carts');
  for (const [product_id, quantity] of items) {
    await send('POST', `/api/carts/${body.id}/items`, { product_id, quantity });
  }
  if (coupon) await send('POST', `/api/carts/${body.id}/coupon`, { code: coupon });
  return body.id;
}

/** Delivers a webhook to the service the way Stripe would, unless told to spoil the signature. */
export async function sendWebhook(type: string, object: object, options: { secret?: string; ageSeconds?: number } = {}): Promise<number> {
  const body = JSON.stringify({ id: `evt_${randomUUID()}`, object: 'event', type, data: { object } });
  const time = Math.floor(Date.now() / 1000) - (options.ageSeconds ?? 0);
  const digest = createHmac('sha256', options.secret ?? WEBHOOK_SECRET).update(`${time}.${body}`).digest('hex');
  const response = await fetch(`http://127.0.0.1:${PORTS.service}/api/webhooks/stripe`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'stripe-signature': `t=${time},v1=${digest}` },
    body,
  });
  return response.status;
}

export async function stripeCharges(): Promise<{ id: string; amount: number; cartId: string }[]> {
  return (await fetch(`http://127.0.0.1:${PORTS.stripe}/stub/charges`)).json() as never;
}
