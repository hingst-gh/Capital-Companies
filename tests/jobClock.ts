/**
 * The clock of a program that a test starts. The tick job waits for a cutoff that is less than 15 minutes away, so by the real clock a test of it would hang before
 * 0, 6, 12 and 18 o'clock UTC.
 */
const shift = (start: string): string => `const go = Date.parse('${start}') - Date.now(), Real = Date;
globalThis.Date = class extends Real { constructor(...a) { if (a.length) super(...a); else super(Real.now() + go); } static now() { return Real.now() + go; } };`;
/** In the middle of a week, and far ahead of the real time, so that the week is open by that too. */
export const MIDWEEK = '2100-01-01T02:00:00Z';
/** What to add to the program's environment so that its clock starts here and goes on from there. */
export const clockFrom = (start = MIDWEEK): { NODE_OPTIONS: string } => ({ NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ''} --import=data:text/javascript,${encodeURIComponent(shift(start)).replaceAll("'", '%27')}`.trim() });
