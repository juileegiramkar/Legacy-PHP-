import { HttpException } from '@nestjs/common';

/**
 * Input validation that behaves like the Laravel rules it replaces: strings are
 * trimmed, empty strings count as missing, numeric strings are integers, and
 * the messages read the same.
 */
export type Rule = (value: unknown, label: string) => string | undefined;

export const string: Rule = (value, label) =>
  typeof value === 'string' ? undefined : `The ${label} field must be a string.`;

export const integer: Rule = (value, label) =>
  toInteger(value) === undefined ? `The ${label} field must be an integer.` : undefined;

export const min =
  (limit: number): Rule =>
  (value, label) =>
    toInteger(value)! < limit ? `The ${label} field must be at least ${limit}.` : undefined;

export const max =
  (limit: number): Rule =>
  (value, label) =>
    toInteger(value)! > limit ? `The ${label} field must not be greater than ${limit}.` : undefined;

export const maxLength =
  (limit: number): Rule =>
  (value, label) =>
    [...(value as string)].length > limit
      ? `The ${label} field must not be greater than ${limit} characters.`
      : undefined;

export const length =
  (size: number): Rule =>
  (value, label) =>
    [...(value as string)].length === size ? undefined : `The ${label} field must be ${size} characters.`;

export const email: Rule = (value, label) =>
  isEmail(value as string) ? undefined : `The ${label} field must be a valid email address.`;

/** Every field is required. The first rule a field breaks is the one reported. */
export function validate<K extends string>(input: unknown, fields: Record<K, Rule[]>): Record<K, unknown> {
  const source = (typeof input === 'object' && input !== null ? input : {}) as Record<string, unknown>;
  const errors: Record<string, string[]> = {};
  const values = {} as Record<K, unknown>;

  for (const field of Object.keys(fields) as K[]) {
    const label = field.replaceAll('_', ' ');
    const value = clean(source[field]);
    const problem = isMissing(value)
      ? `The ${label} field is required.`
      : firstDefined(fields[field], (rule) => rule(value, label));
    if (problem) errors[field] = [problem];
    values[field] = value;
  }

  const messages = Object.values(errors).flat();
  if (messages.length > 0) {
    const others = messages.length - 1;
    const more = others > 0 ? ` (and ${others} more error${others > 1 ? 's' : ''})` : '';
    throw new HttpException({ message: messages[0] + more, errors }, 422);
  }
  return values;
}

/** Follows PHP's FILTER_VALIDATE_INT. */
export function toInteger(value: unknown): number | undefined {
  if (value === true) return 1;
  if (typeof value === 'number') return Number.isSafeInteger(value) ? value : undefined;
  if (typeof value !== 'string' || !/^[+-]?(0|[1-9]\d*)$/.test(value)) return undefined;
  const number = Number(value);
  return Number.isSafeInteger(number) ? number : undefined;
}

const EMAIL_LOCAL = /^[\w!#$%&'*+/=?^`{|}~-]+(\.[\w!#$%&'*+/=?^`{|}~-]+)*$/;
const EMAIL_DOMAIN = /^([a-z0-9]+(-+[a-z0-9]+)*\.)+[a-z][a-z0-9]*(-+[a-z0-9]+)*$/i;

/** Follows PHP's FILTER_VALIDATE_EMAIL, minus quoted names and IP-address domains. */
function isEmail(value: string): boolean {
  const at = value.lastIndexOf('@');
  const local = value.slice(0, at);
  const domain = value.slice(at + 1);
  return (
    at > 0 &&
    local.length <= 64 &&
    value.length <= 254 &&
    domain.split('.').every((part) => part.length <= 63) &&
    EMAIL_LOCAL.test(local) &&
    EMAIL_DOMAIN.test(domain)
  );
}

function clean(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  return value.trim() || null;
}

function isMissing(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  return typeof value === 'object' && Object.keys(value).length === 0;
}

function firstDefined<T, R>(items: T[], pick: (item: T) => R | undefined): R | undefined {
  for (const item of items) {
    const result = pick(item);
    if (result !== undefined) return result;
  }
  return undefined;
}
