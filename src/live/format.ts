/** Numbers and dates as text. The same rules as the sandbox's `src/app/kit.tsx`, which cannot be used here because it loads the engine. */
let exact = false;
/** Called by the app as it draws, before any screen does. */
export function setExact(on: boolean): void { exact = on; }

/** A figure the server could not work out comes as null. */
type Figure = number | null;
const NONE = 'n/a';
const ok = (x: Figure): x is number => x !== null && Number.isFinite(x);
const sign = (c: number, plus: boolean): string => (c < 0 ? '−' : plus && c > 0 ? '+' : '');
const fixed = (x: number, d: number): string => x.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
/** Cents as money: $310, $396.6k, $2,836.8k, $12.3M, or whole dollars when the player asked for exact numbers and they fit. */
export function money(c: Figure, plus = false): string {
  if (!ok(c)) return NONE;
  const d = Math.abs(c) / 100;
  if (d < 999.5 || (exact && d < 1e8)) { const r = Math.round(c / 100) || 0; return sign(r, plus) + '$' + Math.abs(r).toLocaleString('en-US'); }
  return sign(c, plus) + '$' + (d < 9_999_950 ? fixed(d / 1e3, 1) + 'k' : d < 9.9995e8 ? fixed(d / 1e6, 1) + 'M' : fixed(d / 1e9, 1) + 'B');
}
/** The same without the dollar sign, where a whole strip or table is money. */
export const bare = (c: Figure, plus = false): string => money(c, plus).replace('$', '');
/** Short, for the small line of a strip cell: 320k. */
export function short(c: Figure): string {
  if (!ok(c)) return NONE;
  const d = Math.abs(c) / 100;
  return sign(c, false) + (d < 999.5 ? fixed(d, 0) : d < 999_500 ? fixed(d / 1e3, 0) + 'k' : d < 9.9995e8 ? fixed(d / 1e6, 1) + 'M' : fixed(d / 1e9, 1) + 'B');
}
/** A price of one unit: $24.60. */
export const price = (c: Figure): string => (ok(c) ? (c < 0 ? '−$' : '$') + fixed(Math.abs(c) / 100, 2) : NONE);
export function pct(x: Figure, d = 1, plus = false): string {
  if (!ok(x)) return NONE;
  const r = Number((x * 100).toFixed(d)) || 0;
  return sign(r, plus) + fixed(Math.abs(r), d) + '%';
}
/** Without a decimal that says nothing: 30%, not 30.0%. */
export const clean = (text: string): string => text.replace(/\.0(?=%)/, '');
/** A yearly rate as it is written in a contract: 6.3% or 6.27%. */
export const rate = (x: Figure): string => (ok(x) && Math.round(x * 1e4) % 10 !== 0 ? pct(x, 2) : pct(x));
export const count = (x: Figure): string => (ok(x) ? Math.round(x).toLocaleString('en-US') : NONE);
export const one = (x: Figure): string => (ok(x) ? fixed(x, 1) : NONE);
/** Numbers of shares come in thousandths. */
export const shares = (x: Figure): string => (ok(x) ? (x / 1000).toLocaleString('en-US', { maximumFractionDigits: 3 }) : NONE);

export const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
export const gradeTone = (name: string): string => (['AAA', 'AA', 'A'].includes(name) ? 'good' : name === 'BBB' ? '' : name === 'BB' ? 'amber' : 'bad');
/** A real time where the player is: "18:00", or "Sat 18:00" on another day than `now`. */
export function timeOfDay(at: number, now: number): string {
  const t = new Date(at), time = t.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return t.toDateString() === new Date(now).toDateString() ? time : `${t.toLocaleDateString([], { weekday: 'short' })} ${time}`;
}
