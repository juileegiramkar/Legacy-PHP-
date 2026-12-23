import { createHmac } from 'node:crypto';
import http from 'node:http';

export interface Charge {
  id: string;
  amount: number;
  cartId: string | null;
}

interface StoredResponse {
  fingerprint: string;
  status: number;
  body: object;
}

/**
 * The part of Stripe's PaymentIntents API that checkout uses, for tests and
 * benchmarks. Both official SDKs talk to it over HTTP. It follows Stripe's
 * idempotency rules: the same key and parameters replay the first response, and
 * the same key with other parameters is an error.
 *
 * Payment methods: Stripe's own test ids, plus `pm_stub_drop_<n>`, which takes
 * the payment but cuts the connection on the first n requests, so the caller
 * cannot tell whether the charge went through.
 *
 * With `webhook` set it also reports each successful payment as a signed event.
 * Events are sent twice and without waiting, so they race the API's own answer,
 * as they can with Stripe.
 */
export function createStripeStub(
  options: { latencyMs?: number; webhook?: { url: string; secret: string } } = {},
): http.Server {
  const webhooks = { accepted: 0, refused: 0 };
  let charges: Charge[] = [];
  let sequence = 0;
  const stored = new Map<string, StoredResponse>();
  const drops = new Map<string, number>();

  async function sendEvent(payment: object): Promise<void> {
    const { url, secret } = options.webhook!;
    const body = JSON.stringify({ id: `evt_stub_${sequence}`, object: 'event', type: 'payment_intent.succeeded', data: { object: payment } });
    const time = Math.floor(Date.now() / 1000);
    const signature = `t=${time},v1=${createHmac('sha256', secret).update(`${time}.${body}`).digest('hex')}`;
    const headers = { 'content-type': 'application/json', 'stripe-signature': signature };
    const ok = await fetch(url, { method: 'POST', headers, body }).then((response) => response.ok, () => false);
    webhooks[ok ? 'accepted' : 'refused']++;
  }

  function createPayment(params: URLSearchParams): { status: number; body: object } {
    const method = params.get('payment_method') ?? '';
    const amount = Number(params.get('amount'));
    if (method === 'pm_card_visa_chargeDeclined') {
      const error = { type: 'card_error', code: 'card_declined', decline_code: 'generic_decline', message: 'Your card was declined.' };
      return { status: 402, body: { error } };
    }
    const needsAction = method === 'pm_card_authenticationRequired';
    if (!needsAction && !/^pm_card_(visa|mastercard|amex)$|^pm_stub_drop_\d+$/.test(method)) {
      const error = { type: 'invalid_request_error', code: 'resource_missing', param: 'payment_method', message: `No such PaymentMethod: '${method}'` };
      return { status: 400, body: { error } };
    }
    const id = `pi_stub_${++sequence}`;
    const metadata = Object.fromEntries(
      ['cart_id', 'order_id'].flatMap((name) => (params.has(`metadata[${name}]`) ? [[name, params.get(`metadata[${name}]`)]] : [])),
    );
    const payment = { id, object: 'payment_intent', amount, currency: 'usd', status: needsAction ? 'requires_action' : 'succeeded', metadata };
    if (!needsAction) {
      charges.push({ id, amount, cartId: metadata.cart_id ?? null });
      if (options.webhook) for (let copy = 0; copy < 2; copy++) void sendEvent(payment);
    }
    return { status: 200, body: payment };
  }

  return http.createServer(async (req, res) => {
    const send = (status: number, body: object, headers = {}) =>
      res.writeHead(status, { 'content-type': 'application/json', ...headers }).end(JSON.stringify(body));

    if (req.url === '/stub/charges') return send(200, charges);
    if (req.url === '/stub/webhooks') return send(200, webhooks);
    if (req.url === '/stub/reset') {
      charges = [];
      stored.clear();
      drops.clear();
      return send(200, {});
    }
    if (req.method !== 'POST' || req.url !== '/v1/payment_intents') {
      return send(404, { error: { type: 'invalid_request_error', message: 'Unknown stub route' } });
    }

    let raw = '';
    for await (const chunk of req) raw += chunk;
    if (options.latencyMs) await new Promise((resolve) => setTimeout(resolve, options.latencyMs));

    const params = new URLSearchParams(raw);
    const key = req.headers['idempotency-key'] as string | undefined;
    const previous = key ? stored.get(key) : undefined;
    if (previous && previous.fingerprint !== raw) {
      const error = { type: 'idempotency_error', message: 'Keys for idempotent requests can only be used with the same parameters they were first used with.' };
      return send(400, { error });
    }
    const response = previous ?? { ...createPayment(params), fingerprint: raw };
    if (key) stored.set(key, response);

    const dropLimit = Number(/^pm_stub_drop_(\d+)$/.exec(params.get('payment_method') ?? '')?.[1] ?? 0);
    const dropKey = params.get('metadata[cart_id]') ?? '';
    const dropped = drops.get(dropKey) ?? 0;
    if (dropped < dropLimit) {
      drops.set(dropKey, dropped + 1);
      return void req.socket.destroy();
    }
    return send(response.status, response.body, previous ? { 'idempotent-replayed': 'true' } : {});
  });
}
