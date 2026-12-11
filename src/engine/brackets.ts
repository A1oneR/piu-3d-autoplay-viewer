import type { Preview } from '../scene/layout';

export function isPiuBracket(a: number, b: number): boolean {
  if (a === b) return false;
  if (Math.floor(a / 5) === Math.floor(b / 5)) return a % 5 === 2 || b % 5 === 2;
  const low = Math.min(a, b);
  const high = Math.max(a, b);
  return (low === 4 && high === 5) || (low === 3 && high === 6);
}

export function isE5OuterBracket(a: number, b: number): boolean {
  if (Math.floor(a / 5) !== Math.floor(b / 5)) return false;
  const low = Math.min(a, b) % 5;
  const high = Math.max(a, b) % 5;
  return (low === 0 && (high === 1 || high === 4)) || (high === 3 && low === 1) || (low === 3 && high === 4);
}

export function isE5Bracket(a: number, b: number): boolean {
  return isPiuBracket(a, b) || isE5OuterBracket(a, b);
}
export function bracketPair(keys: readonly number[], preview: Preview): [number, number] | undefined {
  if (keys.length !== 2) return;
  const [a, b] = keys;
  if ((preview === 'e5' ? isE5Bracket : isPiuBracket)(a, b)) return a < b ? [a, b] : [b, a];
}
