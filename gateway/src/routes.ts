export const ENDPOINTS = [
  'carts.create',
  'carts.show',
  'carts.items.add',
  'carts.items.remove',
  'carts.coupon',
  'checkout.quote',
  'checkout.create',
  'orders.show',
] as const;

export type Endpoint = (typeof ENDPOINTS)[number];

/** Only the service has this one, so there is no flag for it. */
export type ServiceOnly = 'webhooks.stripe';

export interface RouteMatch {
  endpoint: Endpoint | ServiceOnly;
  /** Cart or order id from the path, when there is one. */
  id?: string;
}

const ROUTES: [method: string, pattern: RegExp, endpoint: Endpoint | ServiceOnly][] = [
  ['POST', /^\/api\/carts\/?$/, 'carts.create'],
  ['GET', /^\/api\/carts\/([^/]+)\/?$/, 'carts.show'],
  ['POST', /^\/api\/carts\/([^/]+)\/items\/?$/, 'carts.items.add'],
  ['DELETE', /^\/api\/carts\/([^/]+)\/items\/[^/]+\/?$/, 'carts.items.remove'],
  ['POST', /^\/api\/carts\/([^/]+)\/coupon\/?$/, 'carts.coupon'],
  ['GET', /^\/api\/checkout\/([^/]+)\/quote\/?$/, 'checkout.quote'],
  ['POST', /^\/api\/checkout\/?$/, 'checkout.create'],
  ['GET', /^\/api\/orders\/([^/]+)\/?$/, 'orders.show'],
  ['POST', /^\/api\/webhooks\/stripe\/?$/, 'webhooks.stripe'],
];

export function matchRoute(method: string, path: string): RouteMatch | undefined {
  for (const [routeMethod, pattern, endpoint] of ROUTES) {
    if (routeMethod !== method) continue;
    const match = pattern.exec(path);
    if (match) return { endpoint, id: match[1]?.toLowerCase() };
  }
  return undefined;
}
