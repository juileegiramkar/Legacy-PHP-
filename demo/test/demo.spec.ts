import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createDemo } from '../src/server';

const listen = (server: http.Server) =>
  new Promise<string>((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)),
  );

describe('demo server', () => {
  let flags: Record<string, string>;
  let servers: http.Server[];
  let url: string;

  beforeEach(async () => {
    flags = { 'checkout.quote': '25' };
    const gateway = http.createServer(async (req, res) => {
      let body = '';
      for await (const chunk of req) body += chunk;
      res.writeHead(409, { 'content-type': 'application/json', 'x-served-by': 'service' });
      res.end(JSON.stringify({ method: req.method, url: req.url, body, key: req.headers['idempotency-key'] }));
    });
    const stripe = http.createServer((_req, res) => {
      res.end(JSON.stringify([{ id: 'pi_1', amount: 100, cartId: 'mine' }, { id: 'pi_2', amount: 200, cartId: 'other' }]));
    });
    const demo = createDemo({
      gatewayUrl: await listen(gateway),
      stripeStubUrl: await listen(stripe),
      redis: {
        hgetall: async () => flags,
        hset: async (_key: string, name: string, value: number) => (flags[name] = String(value)),
      } as never,
      db: { query: async () => ({ rows: [{ id: 1, name: 'Mug', price: '12.50', tiers: null }] }) } as never,
    });
    url = await listen(demo);
    servers = [demo, gateway, stripe];
  });

  afterEach(() => {
    for (const server of servers) {
      server.closeAllConnections();
      server.close();
    }
  });

  const putFlags = (body: string) => fetch(`${url}/demo/flags`, { method: 'PUT', body });

  it('serves the page and nothing else from disk', async () => {
    expect(await (await fetch(url)).text()).toContain('<title>Checkout migration demo</title>');
    expect((await fetch(`${url}/app.js`)).headers.get('content-type')).toContain('text/javascript');
    expect((await fetch(`${url}/%2e%2e/package.json`)).status).toBe(404);
    expect((await fetch(`${url}/package.json`)).status).toBe(404);
  });

  it('passes API calls to the gateway and its answer back unchanged', async () => {
    const response = await fetch(`${url}/api/checkout?x=1`, { method: 'POST', headers: { 'idempotency-key': 'k1' }, body: '{"a":1}' });
    expect(response.status).toBe(409);
    expect(response.headers.get('x-served-by')).toBe('service');
    expect(await response.json()).toEqual({ method: 'POST', url: '/api/checkout?x=1', body: '{"a":1}', key: 'k1' });
  });

  it('answers 502 when the gateway is down', async () => {
    servers[1]!.close();
    servers[1]!.closeAllConnections();
    const log = jest.spyOn(console, 'error').mockImplementation();
    expect((await fetch(`${url}/api/carts`)).status).toBe(502);
    log.mockRestore();
  });

  it('gives the page its products, the flags and the payments for one cart', async () => {
    const setup = await (await fetch(`${url}/demo/setup`)).json();
    expect(setup).toMatchObject({ products: [{ name: 'Mug' }], flags: { 'checkout.quote': 25, 'carts.create': 0 }, showsPayments: true });
    expect(await (await fetch(`${url}/demo/payments?cart=mine`)).json()).toEqual([{ id: 'pi_1', amount: 100 }]);
  });

  it('moves flags', async () => {
    const response = await putFlags('{"checkout.create":100,"checkout.quote":0}');
    expect(await response.json()).toMatchObject({ 'checkout.create': 100, 'checkout.quote': 0 });
    expect(flags).toEqual({ 'checkout.create': '100', 'checkout.quote': '0' });
  });

  it.each(['{"checkout.create":101}', '{"checkout.create":"50"}', '{"nonsense":50}', '{"checkout.create":50,"nonsense":50}', '{}', 'null', '[]', 'oops'])(
    'refuses %s and changes nothing',
    async (body) => {
      expect((await putFlags(body)).status).toBe(422);
      expect(flags).toEqual({ 'checkout.quote': '25' });
    },
  );
});
