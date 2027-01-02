/**
 * Records the preview with sample data (`src/live/sample/`) from a development server with a company in it:
 *
 *   npm run record:sample -- http://localhost:8787 <account id> [origin the server allows]
 *
 * It asks what a player's own app asks, by the same routes, and nothing else: the screens, the leaderboards, our earlier statements, the statements of the listed companies, and the questions
 * of the windows with what stands in them when they open and a few steps of their buttons around that. What is not asked here has no figures in the
 * preview. The arguments must be those of the windows in `src/live/screens/`. A server lets one account ask 120 times a minute, so it takes a while.
 */
import { writeFileSync } from 'node:fs';
import { niceStep, payOf } from '../src/live/preview.ts';
import type { Funds } from '../src/live/preview.ts';
import { keep, keyOf } from '../src/live/sample/recording.ts';
import type { Kept } from '../src/live/sample/recording.ts';
import type { Catalog, CompanyStatements, Me, OrderName, PastStatements, PreviewName, PreviewResults, Ranks } from '../src/live/types.ts';

const [base = 'http://localhost:8787', account = '', origin = 'http://localhost:5173'] = process.argv.slice(2), OUT = new URL('../src/live/sample/data/', import.meta.url);
if (!account) throw new Error('Name the account: the server prints it when it starts.');

async function call<T>(path: string, body?: unknown): Promise<T | null> {
  const r = await fetch(base + path, { method: body ? 'POST' : 'GET', headers: { 'x-dev-account': account, origin, ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  if (r.status === 429) { await new Promise((go) => setTimeout(go, Number(r.headers.get('retry-after') ?? 60) * 1000)); return call(path, body); }
  if (r.ok) return (await r.json()) as T;
  const said = await r.text();
  if (!body) throw new Error(`${path}: ${r.status} ${said}`);
  console.log(`no answer to ${JSON.stringify(body)}: ${said}`);
  return null;
}
const need = async <T>(path: string): Promise<T> => (await call<T>(path))!;

const past = (report: PastStatements['report']): Promise<PastStatements> => need(`/me/statements?report=${report}`);

const recordedAt = new Date().toISOString(), me = await need<Me>('/me'), v = me.view, catalog = await need<Catalog>('/catalog');
const own = { ...(await need<object>('/account')), email: 'player@example.com' }, info = { ...(await need<object>('/info')), signIn: { methods: ['email'], remember: true } };
const world = { recordedAt, clock: await need('/clock'), me, orders: (await need<{ orders: unknown[] }>('/orders')).orders, account: own, info,
  /** As FIN asks on a wide page. */
  past: { month: await past('month'), quarter: await past('quarter'), year: await past('year') }, catalog };
const ranks = await need<Ranks>('/ranks');
const statements: Record<string, CompanyStatements> = {};
for (const c of v.companies) if (c.listed) statements[c.id] = await need(`/companies/${c.id}/statements`);

// --- the questions of the windows -----------------------------------------------------------
type Args = Record<string, unknown>;
type Figures = Record<string, any>;
const previews: Record<string, Kept> = {}, full = new Map<string, unknown>();
async function ask(body: { preview: PreviewName; args: Args } | { order: OrderName; args: Args }, like: string | null = null): Promise<Figures | null> {
  const key = keyOf(body);
  if (!full.has(key)) {
    const r = await call<{ result: unknown }>('/preview', body);
    if (!r) return null;
    full.set(key, r.result);
    previews[key] = keep(r.result, like, like === null ? null : full.get(like));
    if (full.size % 100 === 0) console.log(`${full.size} questions`);
  }
  return full.get(key) as Figures;
}
const look = (preview: PreviewName, args: Args = {}) => ask({ preview, args }), effect = (order: OrderName, args: Args) => ask({ order, args });
const withCredit = (args: Args, credit: number): Args => (credit ? { ...args, credit } : args);
/** As `useFunded` asks: once without credit, and again with what cash does not cover. Gives that credit, or null without figures. */
async function funded(make: (credit: number) => Parameters<typeof ask>[0], funds: (x: Figures) => { funds: Funds | null; loan?: number } = (x) => ({ funds: x as Funds })): Promise<number | null> {
  const x = await ask(make(0));
  if (!x || Object.keys(x).every((k) => k === 'refusal')) return null;
  const f = funds(x), credit = payOf(f.funds, null, f.loan).need;
  if (credit > 0) await ask(make(credit), keyOf(make(0)));
  return credit;
}
/** A preview of its own, and then what the order does to the money. */
async function bought(preview: PreviewName, args: Args, order: OrderName, orderArgs = args): Promise<void> {
  const credit = await funded((c) => ({ preview, args: withCredit(args, c) }));
  if (credit !== null) await effect(order, withCredit(orderArgs, credit));
}
/** As `usePriced` asks. */
const priced = (order: OrderName, args: Args, cost: number | null) => cost === null ? null : funded((c) => ({ order, args: withCredit(args, c) }), (x) => ({ funds: { cashShort: Math.max(0, cost - (x.before?.companyCash ?? 0)), creditAvailable: x.before?.creditLeft ?? 0, canIssueBond: false } }));
/** What the buttons of a stepper reach from `n`, a few taps either way, and the most. */
function around(n: number, step: number, max: number, min = 0, taps = 4): number[] {
  const all = new Set([n, max]), clamp = (x: number): number => Math.max(min, Math.min(max, x));
  for (let i = 0, down = n, up = n; i < taps; i++) { all.add((down = clamp((Math.ceil(down / step) - 1) * step))); all.add((up = clamp((Math.floor(up / step + 1e-9) + 1) * step))); }
  return [...all].filter((x) => x > 0);
}

await look('sourceNow'); await funded((c) => ({ preview: 'sourceNow', args: withCredit({}, c) })); await look('finishNow'); await look('wipe');

// Buildings
const empty = v.me.land.holdings.filter((h) => h.use.kind === 'empty'), list = (await look('buildList')) as unknown as { recipe: string; city: number }[];
for (const c of v.cities) await look('buildList', { city: c.id });
/** See `usualSite` in `Build.tsx`. */
function site(recipe: string, city: number): Args {
  const home = catalog.products.find((p) => p.id === recipe)?.building.homeDistrict ?? 'industrial', here = empty.filter((p) => p.city === city), plot = here.find((p) => p.find?.product === recipe) ?? here.find((p) => !p.find && p.district === home);
  return plot ? { recipe, city, district: plot.district, tenure: plot.bought > 0 ? 'buy' : 'rent', plotId: plot.use.id } : { recipe, city, district: home, tenure: 'buy' };
}
await look('productTree');
/** A lab is asked about again with each product it could work on: all of them in its best city, and elsewhere those the company makes. Only the preview takes the product, not the order. */
const isLab = (id: string): boolean => catalog.products.find((p) => p.id === id)?.building.lab ?? false, researchable = catalog.products.filter((p) => p.researchable).map((p) => p.id), made = new Set<string>(v.me.facilities.map((f) => f.recipe));
for (const { recipe, city } of list) for (const c of v.cities) for (const args of [site(recipe, c.id), ...(c.id === city ? [{ ...site(recipe, c.id), tenure: 'rent' }] : [])]) {
  await bought('build', args, 'build');
  if (isLab(recipe)) for (const researching of researchable) if (c.id === city || made.has(researching)) await funded((credit) => ({ preview: 'build', args: withCredit({ ...args, researching }, credit) }));
}
for (const f of v.me.facilities) {
  const { id } = f;
  for (const [preview, order] of [['expand', 'upgrade'], ['automate', 'automate']] as const) await bought(preview, { id }, order);
  for (const [feature, cost] of Object.entries(f.costs.features)) for (const replace of f.upgrades.length >= (f.upgradeSlots ?? 0) ? f.upgrades.filter((x) => !('leaving' in x && x.leaving)).map((x) => ({ replace: x.id })) : [{}]) await priced('addFeature', { id, feature, ...replace }, cost ?? null);
  for (const x of f.upgrades) await priced('removeFeature', { id, feature: x.id }, 0);
  await priced('prospect', { id }, f.costs.search);
  // A block can be sold in parts.
  for (const args of [{ id }, ...(f.count > 1 ? [10, 50].map((part) => ({ id, count: Math.max(1, Math.round((f.count * part) / 100)) })) : [])]) await priced('divest', args, 0);
  // Another product: what it could make, what each would take, and the money for each way of changing.
  const could = (await look('switchOptions', { id })) as PreviewResults['switchOptions'] | null;
  for (const { products } of could && 'groups' in could ? could.groups : []) for (const { product } of products) {
    const x = await look('switchPreview', { id, product });
    if (!x?.pay) continue;
    if (x.sameSpecialization) await priced('switchProduct', { id, product }, x.pay.cashNeeded ?? 0);
    else for (const route of ['pay', 'close'] as const) await priced('switchProduct', { id, product, route }, x[route].cashNeeded ?? 0);
  }
}
for (const x of v.me.usedMachines) { await priced('sellListedNow', { listing: x.id }, 0); for (const f of x.into) await priced('unlistMachines', { listing: x.id, id: f.id }, f.freight); }
for (const r of v.me.stock.rows) for (const t of [r.target, r.suggestion]) await look('stockTarget', { user: r.user, good: r.good, min: t.min, max: t.max });

// Land and freight
for (const c of v.cities) {
  for (const o of v.me.land.survey.options) await funded((credit) => ({ preview: 'survey', args: withCredit({ city: c.id, product: o.product, plots: 1 }, credit) }));
  for (const d of c.districts) for (const tenure of ['buy', 'rent']) await bought('land', { city: c.id, district: d.id, units: 10, tenure }, 'buyPlot');
  for (const kind of ['port', 'airport']) for (const tenure of ['buy', 'rent']) { const args = { kind, city: c.id, levels: 1, tenure }, x = await look('terminal', args); await priced('openTerminal', args, x?.cost ?? null); }
}
for (const t of v.me.freight.terminals) {
  await effect('closeTerminal', { id: t.id });
  for (const tenure of ['buy', 'rent']) await priced('expandTerminal', { id: t.id, levels: 1, tenure }, (await look('terminal', { kind: t.kind, city: t.city, levels: 1, tenure }))?.cost ?? null);
}
for (const l of v.me.freight.lanes) await effect('closeLane', { id: l.id });
for (const f of v.me.land.listed) for (const tenure of ['buy', 'rent']) await priced('takeListed', { id: f.id, tenure }, tenure === 'buy' ? f.claimCost : 0);
for (const o of v.land.offers) await priced('buyOffer', { id: o.id }, o.ask);
const finds = v.me.land.found.map((f) => f.id);
for (const takes of [[], ...finds.flatMap((id) => [[{ id, tenure: 'buy' }], [{ id, tenure: 'rent' }]])]) await funded((credit) => ({ preview: 'review', args: withCredit({ takes }, credit) }));
for (const h of empty) { const id = h.use.id; await effect('sellPlot', { id }); for (const n of around(Math.round((h.worth ?? 0) / 100), 1000, Infinity)) if (Number.isFinite(n)) await look('askForPlot', { id, price: n * 100 }); }
for (const r of v.freight.routes) for (const mode of ['sea', 'air'] as const) if (!('refusal' in r[mode])) await bought('lane', { mode, a: r.a, b: r.b }, 'openLane');

// Research for sale
for (const o of v.me.researchSale.offers) await priced('buyResearch', { product: o.product, seller: o.company.id, price: o.price }, o.price);
const asked = async (order: OrderName, args: Args, dollars: number): Promise<void> => { for (const n of around(dollars, 10_000, Infinity)) if (Number.isFinite(n)) await effect(order, { ...args, cents: n * 100 }); };
for (const x of v.me.researchSale.lots) await asked('bidResearch', { lot: x.id }, Math.ceil((x.bid ?? x.least ?? 0) / 100));
for (const [product, x] of Object.entries(v.me.researchSale.own)) await asked('offerResearch', { product }, Math.round((x.ask ?? x.worth ?? 0) / 100));

// The company's money
for (const kind of ['borrow', 'repay']) {
  const all = (await look('debt', { kind, amount: 100 }))?.most ?? 0, most = Math.floor(all / 100);
  for (const n of around(Math.min(50_000, most), Math.max(1000, niceStep(most)), most)) await look('debt', { kind, amount: kind === 'repay' && n === most ? all : n * 100 });
}
if (v.me.money.tax.due) await bought('payTaxes', {}, 'payTaxes');
const { bonds } = catalog.rules, lot = bonds.lot / 100;
for (const years of bonds.termWeeks.map((t) => t / 48)) for (const mode of ['partial', 'all']) {
  const q = await look('bondIssue', { amount: bonds.min, years, coupon: 0, mode });
  if (!q) continue;
  const floor = q.leastCoupon ?? 0, top = Math.max(bonds.min / 100, Math.floor((q.canTake ?? 0) / 100 / lot) * lot), first = Math.min(200_000, top);
  for (const n of around(first, 10_000, top)) await look('bondIssue', { amount: n * 100, years, coupon: floor, mode });
  for (const extra of [25, 50, 75, 100]) await look('bondIssue', { amount: first * 100, years, coupon: floor + extra / 10_000, mode });
}
for (const b of v.me.funding.borrowed) if (b.kind === 'bond') await funded((credit) => ({ preview: 'bondCall', args: withCredit({ id: b.id }, credit) }));
for (const o of v.me.funding.offers) await effect('withdrawOffer', { id: o.id });
for (const h of v.me.funding.bondsHeld) for (const n of around(h.face / 100, lot, h.face / 100)) await look('heldBondSale', { id: h.id, face: n * 100 });
/** As the window for automatic buying opens. */
const standing = v.me.funding.bondOrder;
await effect('setBondOrder', { order: { minCouponBp: standing?.minCouponBp ?? 600, worstGrade: standing?.worstGrade ?? 3, minFace: standing?.minFace ?? bonds.min, maxFace: standing?.maxFace ?? 10_000_000_00, maxTerm: standing?.maxTerm ?? bonds.termWeeks[0], limit: standing?.limit ?? 500_000_00, perIssuer: standing?.perIssuer ?? 100_000_00 } });
if (v.me.funding.shares.listed) for (const name of ['newShares', 'ownShareSale'] as const) { const most = (await look(name, { n: 1 }))?.most ?? 0; if (most) for (const n of around(Math.min(most, niceStep(most) * 10), niceStep(most), most)) await look(name, { n }); }
const sale = await look('listing', { newShares: 0, founderShares: 0 });
if (sale) await look('listing', { newShares: Math.ceil((sale.leastNew ?? 0) / 1000) * 1000, founderShares: 0 });
await look('tender', { n: 1, premium: 0.2 });
const paid = Math.floor(Math.max(0, (await look('dividend', { amount: 100 }))?.most ?? 0) / 100), ownCash = Math.max(0, Math.floor(v.me.founder.wealth.ownCash / 100));
for (const n of around(Math.min(10_000, paid), Math.max(100, niceStep(paid)), paid)) await look('dividend', { amount: n * 100 });
for (const n of around(Math.min(10_000, ownCash), niceStep(ownCash), ownCash)) await look('inject', { amount: n * 100 });

// The founder's trades, courses and reset
for (const { company } of v.securities.shares) if (company) for (const side of ['buy', 'sell']) {
  const key = company.id, b = await look('shareOrder', { key, n: 1, side });
  if (!b || !b.most) continue;
  const step = niceStep(b.most);
  for (const n of around(Math.min(b.most, step * 10), step, b.most, 0, 2)) await funded((credit) => ({ preview: 'shareOrder', args: withCredit({ key, n, side }, credit) }), (x) => ({ funds: x.takeover, loan: x.takeover?.loan }));
  const found = await look('sharesFor', { key, cents: 1000_00, side });
  if (found?.shares) await look('shareOrder', { key, n: found.shares, side });
}
for (const { id } of v.securities.bonds) for (const side of ['buy', 'sell']) {
  const q = await look('bondOrder', { id, face: bonds.lot, side });
  if (q?.most) for (const n of around(Math.min(q.most / 100, 10 * lot), lot, q.most / 100, 0, 2)) await look('bondOrder', { id, face: n * 100, side });
}
for (const x of v.me.founder.skills.industries) for (const c of x.offered) if (c.state === 'open') { const args = { domain: x.domain, level: c.level }; await look('course', args); await effect('enroll', args); }
for (const r of v.me.execs.seats) for (const level of [r.level + 1, r.level - 1]) if (level >= 0) await look('executive', { role: r.role, level });
for (const give of [0, 5, 10, 15, 20, 25]) await look('reset', { give: give / 100, weights: { workforce: 1, footprint: 1, vertical: 1 } });

// --- writing it down ------------------------------------------------------------------------
/** An entry a line, so that a new recording shows what changed. */
const lines = (x: object): string => `{\n${Object.entries(x).map(([k, y]) => `${JSON.stringify(k)}:${JSON.stringify(y)}`).join(',\n')}\n}\n`;
for (const [name, x] of Object.entries({ world, ranks, statements, previews })) {
  const text = lines(x), secret = text.replaceAll('player@example.com', '').match(/[\w.+-]+@[\w-]+\.\w+/)?.[0] ?? (text.includes(account) ? 'the account id' : null);
  if (secret) throw new Error(`${name} holds ${secret}. Nothing of it was written.`);
  writeFileSync(new URL(`${name}.json`, OUT), text);
  console.log(`${name}.json: ${Math.round(text.length / 1024)} kB`);
}
console.log(`${full.size} questions of windows`);
