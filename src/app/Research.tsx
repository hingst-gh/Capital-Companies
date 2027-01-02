/** Research in the sandbox: the product a lab works on, and what the company has researched. The parts are drawn in `src/research`; the figures come from the engine. */
import { ALL_PRODUCT_IDS, RECIPES, isLab } from '../data/recipes.ts';
import type { ProductId } from '../data/recipes.ts';
import * as E from '../engine/index.ts';
import type { Facility, GameState } from '../engine/index.ts';
import { LabResearch, ProductPicker, ResearchList, ResearchPast, optionGroups, qualityNotes } from '../research/parts.tsx';
import type { Known } from '../research/parts.tsx';
import type { Act } from './kit.tsx';

const nameOf = (id: string): string => RECIPES[id as ProductId].name;
/** Our own research on a product as of the last finished week, as the live game's server sends it. */
export function knownOf(s: GameState, id: ProductId): Known {
  const weeks = s.researchLog?.[id] ?? [], last = weeks.at(-1);
  return { quality: E.researchQuality(s, id), share: last?.tick === s.tick ? last.share : 0, history: weeks };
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
    </>
  );
}
/** On the page of a building that makes the product: what research is of its quality. Nothing while research does not count for it. */
export function MakerResearch({ s, id, pct }: { s: GameState; id: ProductId; pct: (x: number) => string }) {
  const part = E.researchShare(s, id), known = knownOf(s, id);
  return part > 0 && <div data-help="research-row"><div className="ctl"><span><span className="t1">Research</span><span className="t2">{qualityNotes(known, pct(part)).join(' · ')}</span></span><span /><span className="v">{known.quality}</span></div><ResearchPast weeks={known.history} /></div>;
}
/** What the company has researched, and the labs that work on it. Nothing without either. */
export function CompanyResearch({ s, place, open }: { s: GameState; place: (city: number | undefined) => string; open: (id: number) => void }) {
  const labs = s.facilities.filter((f) => isLab(f.recipe)), ids = new Set<ProductId>([...(Object.keys(s.research ?? {}) as ProductId[]).filter((id) => E.researchQuality(s, id) > 0), ...labs.flatMap((f) => f.researching ?? [])]);
  return ids.size > 0 && <><div className="sec"><h2>Research</h2><span>as of last week</span></div>
    <ResearchList open={open} rows={[...ids].map((id) => ({ quality: E.researchQuality(s, id), share: knownOf(s, id).share ?? 0, product: id, name: nameOf(id), labs: labs.filter((f) => f.researching === id).map((f) => ({ id: f.id, name: `${RECIPES[f.recipe].facilityName} L${f.level}, ${place(f.city)}` })) }))} /></>;
}
