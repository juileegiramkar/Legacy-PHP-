import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { allLegacy, type Flags } from '../src/flags';
import { matchRoute } from '../src/routes';
import { bucket, Router } from '../src/router';
import { createGateway } from '../src/server';

const CART = '9b2f1f0e-6f0a-4c39-9f0e-0c1d2e3f4a5b';

class FakeRedis {
  store = new Map<string, string>();
  down = false;
  async set(key: string, value: string) {
    if (this.down) throw new Error('connection lost');
    const existing = this.store.get(key) ?? null;
    if (existing === null) this.store.set(key, value);
    return existing;
  }
}

const listen = (server: http.Server) =>
  new Promise<string>((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)),
  );

describe('gateway', () => {
  let flags: Flags;
  let redis: FakeRedis;
  let servers: http.Server[];
  let url: string;
  let seen: { backend: string; method: string; url: string; body: string; key?: string }[];

  beforeEach(async () => {
    flags = allLegacy();
    redis = new FakeRedis();
    seen = [];
    const backend = (name: string) =>
      http.createServer(async (req, res) => {
        let body = '';
        for await (const chunk of req) body += chunk;
        seen.push({ backend: name, method: req.method!, url: req.url!, body, key: req.headers['idempotency-key'] as string });
        res.writeHead(201, { 'content-type': 'application/json' }).end(JSON.stringify({ from: name }));
      });
    const legacy = backend('legacy');
    const service = backend('service');
    const router = new Router({ percent: (e) => flags[e] }, redis as never);
    const gateway = createGateway({ router, backends: { legacy: await listen(legacy), service: await listen(service) } });
    url = await listen(gateway);
    servers = [gateway, legacy, service];
  });

  afterEach(() => {
    for (const server of servers) {
      server.closeAllConnections();
      server.close();
    }
  });

  const checkout = (cartId = CART) =>
    fetch(`${url}/api/checkout`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': 'k1' },
      body: JSON.stringify({ cart_id: cartId }),
    });

  it('sends everything to PHP until a flag is raised', async () => {
    const response = await fetch(`${url}/api/carts/${CART}`);
    expect(response.headers.get('x-served-by')).toBe('legacy');
  });

  it('moves one endpoint without touching the others', async () => {
    flags['checkout.quote'] = 100;
    const quote = await fetch(`${url}/api/checkout/${CART}/quote?state=CA`);
    const cart = await fetch(`${url}/api/carts/${CART}`);
    expect(quote.headers.get('x-served-by')).toBe('service');
    expect(cart.headers.get('x-served-by')).toBe('legacy');
    expect(seen[0]!.url).toBe(`/api/checkout/${CART}/quote?state=CA`);
  });

  it('sends Stripe webhooks to the service whatever the flags say, byte for byte', async () => {
    const body = '{ "id":"evt_1",  "amount":1.0 }';
    const response = await fetch(`${url}/api/webhooks/stripe`, { method: 'POST', body });
    expect(response.headers.get('x-served-by')).toBe('service');
    expect(seen[0]!.body).toBe(body);
  });

  it('passes the status, body and headers through unchanged', async () => {
    const response = await checkout();
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ from: 'legacy' });
    expect(seen[0]).toMatchObject({ method: 'POST', body: JSON.stringify({ cart_id: CART }), key: 'k1' });
  });

  it('keeps checkout retries on the version that saw the first attempt', async () => {
    flags['checkout.create'] = 100;
    await checkout();
    flags['checkout.create'] = 0;
    const retry = await checkout(` ${CART.toUpperCase()} `);
    expect(retry.headers.get('x-served-by')).toBe('service');
  });

  it('refuses checkouts it cannot pin instead of risking a second charge', async () => {
    redis.down = true;
    expect((await checkout()).status).toBe(503);
    expect(seen).toHaveLength(0);
    expect((await fetch(`${url}/api/carts/${CART}`)).status).toBe(201);
  });

  it('falls back to PHP for reads when the service is down, but not for writes', async () => {
    flags['carts.show'] = flags['checkout.create'] = 100;
    servers[2]!.closeAllConnections();
    await new Promise((resolve) => servers[2]!.close(resolve));
    const read = await fetch(`${url}/api/carts/${CART}`);
    expect(read.headers.get('x-served-by')).toBe('legacy');
    expect((await checkout()).status).toBe(502);
    expect(seen.filter((r) => r.method === 'POST')).toHaveLength(0);
  });
});

describe('routing helpers', () => {
  it('spreads ids evenly over the buckets', () => {
    const below25 = Array.from({ length: 10_000 }, (_, i) => bucket(`cart-${i}`)).filter((b) => b < 25).length;
    expect(below25).toBeGreaterThan(2300);
    expect(below25).toBeLessThan(2700);
  });

  it('leaves unknown paths and methods unmatched', () => {
    expect(matchRoute('DELETE', '/api/checkout')).toBeUndefined();
    expect(matchRoute('GET', '/api/elsewhere')).toBeUndefined();
  });
});
