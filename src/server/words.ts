/**
 * The engine's sentences as players read them. The engine and the sandbox speak of ticks, and some buildings have an internal code in their
 * name ("Commercial Storefront (R8)"). Both stay as they are there, as notices are saved with the world. What the server sends goes through here.
 */
const SWAPS: readonly (readonly [RegExp, string])[] = [
  [/ \([A-Z]\d+\)/g, ''],
  [/\b(?:for|until) the (?:next )?tick\b/g, 'until this week resolves'],
  [/\bbefore the (?:next )?tick\b/g, 'before this week resolves'],
  [/\bat the (?:next )?tick\b/g, 'when this week resolves'],
];
export const plainWords = (text: string): string => SWAPS.reduce((t, [from, to]) => t.replace(from, to), text);

/** The fields of an answer that hold a sentence. Others may hold a name that a player chose, which is never changed. */
const SENTENCES = new Set(['refusal', 'text', 'note', 'reason', 'blocked', 'why', 'warning']);
/** The same answer, with its sentences in plain words. */
export function worded<T>(answer: T): T {
  const walk = (v: unknown, key = ''): unknown =>
    typeof v === 'string' ? (SENTENCES.has(key) ? plainWords(v) : v)
      : Array.isArray(v) ? v.map((x) => walk(x, key))
        : typeof v === 'object' && v !== null ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, k)])) : v;
  return walk(answer) as T;
}
