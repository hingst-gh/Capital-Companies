/** Research in the sandbox: the product a lab works on, and what the company has researched. The parts are drawn in `src/research`; the figures come from the engine. */
import { ALL_PRODUCT_IDS, RECIPES, isLab } from '../data/recipes.ts';
import type { ProductId } from '../data/recipes.ts';
import * as E from '../engine/index.ts';
import type { Facility, GameState } from '../engine/index.ts';
import { LabResearch, LicenceFigures, LicenceOffers, ProductPicker, ResearchList, ResearchPast, offeredNotes, optionGroups, qualityNotes, usedNotes } from '../research/parts.tsx';
import type { Known, Offered, Writes } from '../research/parts.tsx';
import { money, price } from './kit.tsx';
import { ResearchSales } from './ResearchSale.tsx';
import type { Act } from './kit.tsx';

const nameOf = (id: string): string => RECIPES[id as ProductId].name;
/** Our own research on a product as of the last finished week, as the live game's server sends it. */
export function knownOf(s: GameState, id: ProductId): Known {
  const weeks = s.researchLog?.[id] ?? [], last = weeks.at(-1);
  return { quality: E.researchQuality(s, id), share: last?.tick === s.tick ? last.share : 0, history: weeks };
}
const WRITE: Writes = { money, price, units: (milli) => (milli / 1000).toLocaleString('en-US', { maximumFractionDigits: milli < 100_000 ? 1 : 0 }) };
/** What we offer of our research on a product, as the live game's server sends it. */
function offeredOf(s: GameState, id: ProductId): Offered {
  const r = s.royalties?.[id], week = r?.week, coverage = E.coverageOf(s, id);
  return { why: E.whyNoTaker(s, id), coverage, ready: coverage > 0, lastWeek: week?.tick === s.tick ? { coverage: week.cover, used: week.used, units: week.units, income: week.income } : null, total: { units: r?.units ?? 0, income: r?.income ?? 0 } };
}
/** One step of a royalty: a part of the product's reference price. */
const royaltyStep = (id: ProductId): number => Math.max(1, Math.round(RECIPES[id].referenceUnitPriceCents * 0.005));
const within = (id: ProductId, cents: number): number => Math.max(1, Math.min(E.mostRoyalty(id), cents));
/** The royalty we ask for licences on a product. A change is published with next week's prices. */
function Royalty({ s, id, act, off, name = 'Royalty for a license' }: { s: GameState; id: ProductId; act: Act; off: boolean; name?: string }) {
  const p = s.policy[id], now = p?.royalty ?? null, next = p?.pendingRoyalty === undefined ? now : p.pendingRoyalty, x = offeredOf(s, id), step = royaltyStep(id), shut = off || (!x.ready && next === null);
  return (
    <div className="ctl" data-help="licence-royalty">
      <span><span className="t1">{name}</span>{offeredNotes(x, E.researchQuality(s, id), WRITE).map((t) => <span className="t2" key={t}>{t}</span>)}
        {next !== now && <span className="t2">{now === null ? 'not offered now' : `now ${price(now)}`}<span className="amber"> → {next === null ? 'no longer offered' : price(next)} next week</span></span>}
        {next !== null && <button className="lnk" disabled={off} onClick={() => act(E.setRoyalty(s, id, null))}>stop offering</button>}</span>
      <button className="step" aria-label={`Lower the royalty for ${nameOf(id)}`} disabled={shut || next === null || next <= 1} onClick={() => act(E.setRoyalty(s, id, within(id, next! - step)))}>−</button>
      <span className="v">{next === null ? 'none' : price(next)}</span>
      <button className="step" aria-label={`Raise the royalty for ${nameOf(id)}`} disabled={shut || !x.ready} onClick={() => act(E.setRoyalty(s, id, within(id, (next ?? 0) + step)))}>+</button>
    </div>
  );
}
/** On the page of a building that makes the product: whose research went into it last week, what we pay and accept for a licence, and what is offered. */
export function MakerLicences({ s, id, act, off }: { s: GameState; id: ProductId; act: Act; off: boolean }) {
  if (E.researchShare(s, id) <= 0) return null;
  const w = E.licencesUsed(s, id), t = s.licensedIn?.[id], p = s.policy[id], most = p?.maxRoyalty ?? null, least = p?.minResearch ?? null, step = royaltyStep(id), named = (key: string): string | null => { const c = E.companyById(E.worldOf(s), key); return c ? E.nameOf(c) : null; };
  const used = (w?.used ?? []).map((x) => ({ ...x, name: named(x.from) })), quality = E.researchUsed(s, id), set = (x: { maxRoyalty?: number | null; minQuality?: number | null }) => act(E.setLicenceLimits(s, id, x));
  return (
    <>
      <div className="sec"><h2>Licenses on research</h2><span>apply next week</span></div>
      <div className="rows">
        <div className="ctl" data-help="licence-used"><span><span className="t1">Research used last week</span>{usedNotes({ why: E.whyNoLicence(s, id), last: t?.last ?? null, total: { units: t?.units ?? 0, paid: t?.paid ?? 0 }, quality, made: w?.made ?? 0, units: used.reduce((a, x) => a + x.units, 0), paid: used.reduce((a, x) => a + x.paid, 0), from: used }, WRITE).map((t) => <span className="t2" key={t}>{t}</span>)}</span><span /><span className="v">{Math.round(quality)}</span></div>
        <div className="ctl" data-help="licence-most"><span><span className="t1">Highest royalty</span><span className="t2">the most we pay a unit for better research than ours · with none set we use our own</span>{most !== null && <button className="lnk" disabled={off} onClick={() => set({ maxRoyalty: null })}>use no license</button>}</span>
          <button className="step" aria-label="Lower the highest royalty" disabled={off || most === null || most <= 1} onClick={() => set({ maxRoyalty: within(id, most! - step) })}>−</button><span className="v">{most === null ? 'none' : price(most)}</span>
          <button className="step" aria-label="Raise the highest royalty" disabled={off || (most ?? 0) >= E.mostRoyalty(id)} onClick={() => set({ maxRoyalty: within(id, (most ?? 0) + step) })}>+</button></div>
        <div className="ctl" data-help="licence-least"><span><span className="t1">Lowest research quality</span><span className="t2">licenses on research under this are left alone · it has to be better than ours in any case</span></span>
          <button className="step" aria-label="Lower the research quality we accept" disabled={off || !least} onClick={() => set({ minQuality: Math.max(0, (least ?? 0) - 5) })}>−</button><span className="v">{least ?? 'any'}</span>
          <button className="step" aria-label="Raise the research quality we accept" disabled={off || (least ?? 0) >= 100} onClick={() => set({ minQuality: Math.min(100, (least ?? 0) + 5) })}>+</button></div>
      </div>
      <LicenceOffers offers={E.licenceOffers(s, id).map((o) => ({ ...o, name: named(o.company) }))} own={E.researchQuality(s, id)} most={most} least={least} write={WRITE} />
      <ResearchSales s={s} act={act} only={id} sells={false} />
    </>
  );
}
/** What the building is there for: its product, or what a lab researches. */
export const workOf = (f: Facility): string => (!isLab(f.recipe) ? nameOf(f.recipe) : f.researching ? `Research · ${nameOf(f.researching)}` : 'Research');

export function LabPicker({ s, value, pick, none, off }: { s: GameState; value: ProductId | null; pick: (id: ProductId | null) => void; none: string; off?: boolean }) {
  const groups = optionGroups(ALL_PRODUCT_IDS.filter(E.canResearch), s.facilities.map((f) => f.recipe), E.productTree(), nameOf);
  return <ProductPicker groups={groups} value={value} pick={(id) => pick(id as ProductId | null)} name={nameOf} quality={(id) => E.researchQuality(s, id as ProductId)} none={none} off={off} />;
}
/** On a lab's page: the product it works on, how far the company has come with it, and what the lab adds. */
export function LabPart({ s, f, act, off }: { s: GameState; f: Facility; act: Act; off: boolean }) {
  const to = f.researching ?? null;
  return (
    <>
      <div className="sec"><h2>Research</h2><span>as of last week</span></div>
      <div className="rows"><div className="ctl rs-pick">
        <span><span className="t1">Product to research</span><span className="t2">a change is free and applies next week · what we know of the old product stays</span></span>
        <LabPicker s={s} value={to} pick={(id) => act(E.setResearch(s, f.id, id))} none="No product: the lab stands idle" off={off} />
      </div></div>
      <LabResearch product={to && nameOf(to)} known={to && knownOf(s, to)} perWeek={to && E.researchOf(s, f.recipe, E.capacityOf(f, s.tick + 1), to)} />
      {to && <><div className="sec"><h2>Licenses to others</h2><span>prices publish next week</span></div><div className="rows"><Royalty s={s} id={to} act={act} off={off} /></div><LicenceFigures x={offeredOf(s, to)} write={WRITE} /><div className="sec"><h2>Buy and sell research</h2><span>booked at once</span></div><ResearchSales s={s} act={act} only={to} /></>}
    </>
  );
}
/** On the page of a building that makes the product: what research is of its quality. Nothing while research does not count for it. */
export function MakerResearch({ s, id, pct }: { s: GameState; id: ProductId; pct: (x: number) => string }) {
  const part = E.researchShare(s, id), known = knownOf(s, id);
  return part > 0 && <div data-help="research-row"><div className="ctl"><span><span className="t1">Research</span><span className="t2">{qualityNotes(known, pct(part)).join(' · ')}</span></span><span /><span className="v">{known.quality}</span></div><ResearchPast weeks={known.history} /></div>;
}
/** What the company has researched, and the labs that work on it. Nothing without either. */
export function CompanyResearch({ s, place, open, act }: { act: Act; s: GameState; place: (city: number | undefined) => string; open: (id: number) => void }) {
  const labs = s.facilities.filter((f) => isLab(f.recipe)), ids = new Set<ProductId>([...(Object.keys(s.research ?? {}) as ProductId[]).filter((id) => E.researchQuality(s, id) > 0), ...labs.flatMap((f) => f.researching ?? [])]);
  const sells = E.canTradeResearch(s);
  return (ids.size > 0 || sells) && <><div className="sec"><h2>Research</h2><span>as of last week</span></div>
    <ResearchList open={open} rows={[...ids].map((id) => ({ quality: E.researchQuality(s, id), share: knownOf(s, id).share ?? 0, product: id, name: nameOf(id), labs: labs.filter((f) => f.researching === id).map((f) => ({ id: f.id, name: `${RECIPES[f.recipe].facilityName} L${f.level}, ${place(f.city)}` })) }))} />
    {[...ids].filter((id) => labs.some((f) => f.researching === id) || s.policy[id]?.royalty !== undefined).map((id) => <Royalty key={id} s={s} id={id} act={act} off={!!s.frozen} name={`License for ${nameOf(id)}`} />)}
    {sells && <ResearchSales s={s} act={act} />}</>;
}
