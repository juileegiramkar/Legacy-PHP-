/**
 * Recorded-style traffic: a list of shopping sessions generated from a fixed
 * seed, so every run replays exactly the same requests.
 */
export interface Session {
  items: [productId: number, quantity: number][];
  coupon?: string;
  state: string;
  /** Quotes asked for before checking out. */
  quotes: number;
  /** The first card is declined and the shopper tries another. */
  declinedFirst: boolean;
  /** How the client repeats its checkout request, if it does. */
  retry: 'none' | 'after' | 'overlapping';
}

export function sessions(count: number, options: { overlapping: boolean; seed?: number }): Session[] {
  const random = generator(options.seed ?? 20240101);
  const int = (min: number, max: number) => min + Math.floor(random() * (max - min + 1));
  const pick = <T>(values: T[]): T => values[int(0, values.length - 1)]!;

  return Array.from({ length: count }, () => {
    const products = new Set(Array.from({ length: int(1, 8) }, () => int(1001, 6000)));
    const retry = random();
    return {
      items: [...products].map((id): [number, number] => [id, int(1, 6)]),
      coupon: random() < 0.3 ? pick(['LIMITED', 'SAVE10', 'ODD15']) : undefined,
      state: pick(['CA', 'NY', 'TX', 'WA']),
      quotes: int(1, 4),
      declinedFirst: random() < 0.05,
      retry: retry < 0.1 ? 'after' : retry < 0.2 && options.overlapping ? 'overlapping' : 'none',
    };
  });
}

/** mulberry32 */
function generator(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
