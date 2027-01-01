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
/** Cents as money: $310, $396.6k, $2.8M, $1.5B, or whole dollars when the player asked for exact numbers and they fit. */
export function money(c: Figure, plus = false): string {
  if (!ok(c)) return NONE;
  const d = Math.abs(c) / 100;
  if (d < 999.5 || (exact && d < 1e8)) { const r = Math.round(c / 100) || 0; return sign(r, plus) + '$' + Math.abs(r).toLocaleString('en-US'); }
  return sign(c, plus) + '$' + (d < 999_950 ? fixed(d / 1e3, 1) + 'k' : d < 9.9995e8 ? fixed(d / 1e6, 1) + 'M' : fixed(d / 1e9, 1) + 'B');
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
/** A part that may move by very little: one decimal, or two when the player asked for exact numbers. */
export const fine = (x: Figure, plus = false): string => (!exact && ok(x) && x !== 0 && Math.abs(x) < 0.0005 ? 'under 0.1%' : pct(x, exact ? 2 : 1, plus));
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
  const t = new Date(Math.round(at / 60_000) * 60_000), time = t.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return t.toDateString() === new Date(now).toDateString() ? time : `${t.toLocaleDateString([], { weekday: 'short' })} ${time}`;
}

// --- for OPS, ME and FUNDING: the sandbox's own formats, all of which take a figure that is missing ---------
/** Whole dollars, for panels and windows: $396,600. */
export function usd(c: Figure, plus = false): string { if (!ok(c)) return NONE; const r = Math.round(c / 100) || 0; return sign(r, plus) + '$' + Math.abs(r).toLocaleString('en-US'); }
/** A quantity, which comes in thousandths: 12.5, or 1,250 from a hundred up. */
export const qty = (milli: Figure): string => (ok(milli) ? (milli / 1000).toLocaleString('en-US', { maximumFractionDigits: milli < 100_000 ? 1 : 0 }) : NONE);
export const many = (n: number, word: string): string => `${count(n)} ${word}${n === 1 ? '' : 's'}`;
/** Shares in a table: one decimal at most, none from a million up, and short from ten million up. */
export function fewShares(n: Figure): string {
  if (!ok(n)) return NONE;
  const x = n / 1000;
  return x > 0 && x < 0.1 ? '<0.1' : x < 9_999_950 ? x.toLocaleString('en-US', { maximumFractionDigits: x < 999_950 ? 1 : 0 }) : x < 9.9995e8 ? fixed(x / 1e6, 1) + 'M' : fixed(x / 1e9, 1) + 'B';
}
export const manyShares = (n: Figure): string => `${shares(n)} share${n === 1000 ? '' : 's'}`;
/** A part of a company, however small. */
export const partText = (x: Figure): string => (ok(x) && x > 0 && x < 0.0005 ? '<0.1%' : pct(x));
/** The calendar of the game: 4 weeks to a month, 12 months to a year. */
export const YEAR_WEEKS = 48, QUARTER_WEEKS = 12, MONTH_WEEKS = 4;
export const timeLeft = (weeks: Figure): string => (!ok(weeks) ? NONE : weeks >= YEAR_WEEKS ? `${one(weeks / YEAR_WEEKS)} yr` : `${weeks} wk`);
/** Real time, for what fills up by itself whatever is played: a week of the game takes 6 hours. "about 12 days", or "about 18 hours" under a day. */
export function realTime(weeks: number): string { const days = Math.round(weeks / 4); return `about ${weeks < 4 ? many(weeks * 6, 'hour') : many(days, 'day')}`; }
/** The month that a week fell in: Mar Y2. */
export function monthYear(tick: number): string { const t = Math.max(0, tick - 1), m = MONTHS[Math.floor((t % YEAR_WEEKS) / MONTH_WEEKS)]; return `${m[0]}${m.slice(1).toLowerCase()} Y${Math.floor(t / YEAR_WEEKS) + 1}`; }
/** Units of land. */
export const area = (n: Figure): string => (ok(n) && n < 1 ? fixed(n, 2) : one(n));
/** A company's name without its legal form, for use inside a sentence. */
export const briefName = (name: string): string => name.replace(/[ ,]+(LLC|Inc|Ltd|Corp|PLC)\.?$/i, '') || name;
