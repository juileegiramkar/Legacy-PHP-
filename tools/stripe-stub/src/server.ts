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
 */
export function createStripeStub(options: { latencyMs?: number } = {}): http.Server {
  let charges: Charge[] = [];
  let sequence = 0;
  const stored = new Map<string, StoredResponse>();
  const drops = new Map<string, number>();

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
    if (!needsAction) charges.push({ id, amount, cartId: params.get('metadata[cart_id]') });
    return { status: 200, body: { id, object: 'payment_intent', amount, currency: 'usd', status: needsAction ? 'requires_action' : 'succeeded' } };
  }

  return http.createServer(async (req, res) => {
    const send = (status: number, body: object, headers = {}) =>
      res.writeHead(status, { 'content-type': 'application/json', ...headers }).end(JSON.stringify(body));

    if (req.url === '/stub/charges') return send(200, charges);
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
