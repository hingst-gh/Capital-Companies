/**
 * Just enough of a page to try the help on: HTML as `renderToStaticMarkup` writes it, as a tree with the few methods `src/help/find.ts` uses. The project
 * has no DOM for tests. Selectors: tags, classes, [attributes], :nth-child(n), spaces, `>` and commas. Nothing has a size; `style="display:none"` hides.
 */
type Hit = (el: El) => boolean;
const VOID = /^(input|br|hr|img|col|path|polyline)$/;
const plain = (s: string): string => s.replaceAll('&quot;', '"').replaceAll('&#x27;', "'").replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');

function compound(text: string): Hit {
  const tests: Hit[] = [];
  const rest = text.replace(/\[([\w-]+)(?:="([^"]*)")?\]|:nth-child\((\d+)\)|\.([\w-]+)|^([a-z][\w]*)/gi, (_, attr, value, nth, cls, tag) => {
    tests.push(attr ? (el) => (value === undefined ? el.attrs.has(attr) : el.attrs.get(attr) === value) : nth ? (el) => el.parentElement?.children.indexOf(el) === Number(nth) - 1
      : cls ? (el) => (el.attrs.get('class') ?? '').split(/\s+/).includes(cls) : (el) => el.tag === tag);
    return '';
  });
  if (rest) throw new Error(`helpDom does not know the selector ${text}`);
  return (el) => tests.every((t) => t(el));
}
function selector(text: string): Hit {
  const ways = text.split(/,(?![^[]*\])/).map((one) => {
    const parts = one.trim().match(/>|(?:\[[^\]]*\]|[^\s>])+/g) ?? [];
    return (el: El): boolean => {
      const from = (at: El | null, n: number): boolean => {
        if (n < 0) return true;
        const near = parts[n] === '>', hit = compound(parts[near ? n - 1 : n]), next = near ? n - 2 : n - 1;
        for (let p = at; p; p = near ? null : p.parentElement) if (hit(p) && from(p.parentElement, next)) return true;
        return false;
      };
      return compound(parts[parts.length - 1])(el) && from(el.parentElement, parts.length - 2);
    };
  });
  return (el) => ways.some((w) => w(el));
}

export class El {
  children: El[] = []; parentElement: El | null = null; attrs = new Map<string, string>(); texts: (string | El)[] = [];
  /** Pressing it, as the browser would once nothing has stopped the press. */
  onClick: () => void = () => {};
  readonly tag: string;
  constructor(tag: string) { this.tag = tag; }
  get textContent(): string { return this.texts.map((t) => (typeof t === 'string' ? t : t.textContent)).join(''); }
  get nextElementSibling(): El | null { const all = this.parentElement?.children ?? []; return all[all.indexOf(this) + 1] ?? null; }
  get disabled(): boolean { return this.attrs.has('disabled'); }
  get isConnected(): boolean { return true; }
  getAttribute(name: string): string | null { return this.attrs.get(name) ?? null; }
  getClientRects(): number[] { for (let p: El | null = this; p; p = p.parentElement) if (/display: ?none/.test(p.attrs.get('style') ?? '') || p.attrs.has('hidden')) return []; return [1]; }
  matches(s: string): boolean { return selector(s)(this); }
  closest(s: string): El | null { const hit = selector(s); for (let p: El | null = this; p; p = p.parentElement) if (hit(p)) return p; return null; }
  querySelectorAll(s: string): El[] { const hit = selector(s), out: El[] = [], go = (el: El): void => { for (const c of el.children) { if (hit(c)) out.push(c); go(c); } }; go(this); return out; }
  querySelector(s: string): El | null { return this.querySelectorAll(s)[0] ?? null; }
  click(): void { this.onClick(); }
}
/** The HTML inside one element, which is what the help gets for the frame of the app. */
export function dom(html: string): El & ParentNode {
  const root = new El('div');
  let at = root;
  for (const [, close, tag, attrs, self, text] of html.matchAll(/<(\/?)([a-z][\w]*)((?:\s+[\w-]+(?:="[^"]*")?)*)\s*(\/?)>|([^<]+)/gi)) {
    if (text !== undefined) { at.texts.push(plain(text)); continue; }
    if (close) { at = at.parentElement ?? root; continue; }
    const el = new El(tag.toLowerCase());
    for (const [, name, value] of attrs.matchAll(/([\w-]+)(?:="([^"]*)")?/g)) el.attrs.set(name, plain(value ?? ''));
    el.parentElement = at; at.children.push(el); at.texts.push(el);
    if (!self && !VOID.test(el.tag)) at = el;
  }
  return root as unknown as El & ParentNode;
}
