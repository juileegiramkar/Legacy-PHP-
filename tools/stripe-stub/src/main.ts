import { createStripeStub } from './server';

const port = Number(process.env.PORT ?? 12111);
createStripeStub({ latencyMs: Number(process.env.STUB_LATENCY_MS ?? 0) }).listen(port, () =>
  console.log(`stripe stub listening on ${port}`),
);
