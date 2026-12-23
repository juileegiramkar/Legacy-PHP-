/** Uppercases ASCII only, like PHP's strtoupper(). */
export const normaliseState = (state: string): string => state.replace(/[a-z]/g, (letter) => letter.toUpperCase());
