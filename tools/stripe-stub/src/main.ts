import { createStripeStub } from './server';

const { PORT = '12111', STUB_LATENCY_MS = '0', WEBHOOK_URL, WEBHOOK_SECRET } = process.env;
createStripeStub({
  latencyMs: Number(STUB_LATENCY_MS),
  webhook: WEBHOOK_URL && WEBHOOK_SECRET ? { url: WEBHOOK_URL, secret: WEBHOOK_SECRET } : undefined,
}).listen(Number(PORT), () => console.log(`stripe stub listening on ${PORT}`));
