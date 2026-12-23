/** Money is held in whole cents. PostgreSQL numerics arrive as strings such as "12.50". */
export function toCents(amount: string): number {
  return toScaled(amount, 2);
}

export function formatCents(cents: number): string {
  const digits = String(Math.abs(cents)).padStart(3, '0');
  return `${cents < 0 ? '-' : ''}${digits.slice(0, -2)}.${digits.slice(-2)}`;
}

/** Reads a decimal string as a whole number of 10^-places units. */
export function toScaled(amount: string, places: number): number {
  const [, sign, whole, fraction = ''] = /^(-?)(\d+)(?:\.(\d+))?$/.exec(amount) ?? [];
  if (whole === undefined || fraction.length > places) throw new Error(`Cannot read "${amount}" to ${places} places`);
  return Number(sign + whole + fraction.padEnd(places, '0'));
}

/** a × b ÷ c, rounded half away from zero like PHP's round(). Exact, for c > 0. */
export function multiplyDivide(a: number, b: number, c: number): number {
  const product = BigInt(a) * BigInt(b);
  const divisor = BigInt(c);
  const magnitude = ((product < 0n ? -product : product) * 2n + divisor) / (divisor * 2n);
  return Number(product < 0n ? -magnitude : magnitude);
}
