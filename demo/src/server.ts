import { readFile } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { readFlags, writeFlag } from '@checkout/gateway/dist/flags';
import { ENDPOINTS, type Endpoint } from '@checkout/gateway/dist/routes';
import type { Redis } from 'ioredis';
import type { Pool } from 'pg';

export interface DemoOptions {
  gatewayUrl: string;
  /** Lets the page show what was charged. Leave out when using Stripe itself. */
  stripeStubUrl?: string;
  redis: Redis;
  db: Pick<Pool, 'query'>;
}

const PUBLIC = path.resolve(__dirname, '../public');
const FILES: Record<string, [file: string, type: string]> = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
};

/**
 * Serves the demo page and passes its /api calls to the gateway. It also lets
 * the page move the flags, so do not run it next to a real shop.
 */
export function createDemo(options: DemoOptions): http.Server {
  return http.createServer((req, res) => {
    handle(options, req, res).catch((error: Error) => {
      console.error(`${req.method} ${req.url}:`, error.message);
      if (res.headersSent) res.destroy();
      else send(res, 502, { message: 'The demo could not reach the shop.' });
    });
  });
}

async function handle(options: DemoOptions, req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://demo');
  if (url.pathname.startsWith('/api/')) return proxy(options.gatewayUrl, req, res);

  const route = `${req.method} ${url.pathname}`;
  if (route === 'GET /demo/setup') return send(res, 200, await setup(options));
  if (route === 'GET /demo/payments') return send(res, 200, await payments(options, url.searchParams.get('cart')));
  if (route === 'PUT /demo/flags') return setFlags(options, req, res);

  const file = req.method === 'GET' ? FILES[url.pathname] : undefined;
  if (!file) return send(res, 404, { message: 'Not found.' });
  const content = await readFile(path.join(PUBLIC, file[0]));
  res.writeHead(200, { 'content-type': file[1], 'cache-control': 'no-cache' }).end(content);
}

/** The products a shopper would want. The later ones are edge cases for the tests. */
async function setup({ db, redis, stripeStubUrl }: DemoOptions) {
  const products = await db.query(
    `SELECT p.id::int, p.name, p.price,
            (SELECT json_agg(json_build_object('quantity', t.min_qty, 'price', t.price::text) ORDER BY t.min_qty)
             FROM price_tiers t WHERE t.product_id = p.id) AS tiers
     FROM products p WHERE p.active AND p.id <= 8 ORDER BY p.id`,
  );
  return { products: products.rows, flags: await readFlags(redis), showsPayments: Boolean(stripeStubUrl) };
}

async function payments({ stripeStubUrl }: DemoOptions, cart: string | null) {
  if (!stripeStubUrl) return [];
  const response = await fetch(`${stripeStubUrl}/stub/charges`);
  const charges = (await response.json()) as { id: string; amount: number; cartId: string | null }[];
  return charges.filter((charge) => charge.cartId === cart).map(({ id, amount }) => ({ id, amount }));
}

async function setFlags({ redis }: DemoOptions, req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  let input: unknown;
  try {
    input = JSON.parse(await text(req));
  } catch {
    input = null;
  }
  const entries = Object.entries(input ?? {}) as [Endpoint, number][];
  const valid = entries.every(([name, percent]) => ENDPOINTS.includes(name) && Number.isInteger(percent) && percent >= 0 && percent <= 100);
  if (entries.length === 0 || !valid) return send(res, 422, { message: 'Send endpoint names with a percentage from 0 to 100.' });
  for (const [name, percent] of entries) await writeFlag(redis, name, percent);
  send(res, 200, await readFlags(redis));
}

function proxy(gatewayUrl: string, req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  return new Promise((resolve, reject) => {
    const upstream = http.request(gatewayUrl + req.url, { method: req.method, headers: req.headers }, (reply) => {
      res.writeHead(reply.statusCode ?? 502, reply.headers);
      reply.pipe(res);
      reply.on('error', reject);
      reply.on('end', resolve);
    });
    upstream.on('error', reject);
    res.on('close', () => upstream.destroy());
    req.pipe(upstream);
  });
}

async function text(req: http.IncomingMessage): Promise<string> {
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 10_000) return '';
  }
  return body;
}

function send(res: http.ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
}
