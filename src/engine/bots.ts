/**
 * Scripted players for headless playtests. Each strategy is a function called before every
 * tick; it may only use the same actions a human has. They allow the whole credit line for every purchase.
 */
import { ALL_PRODUCT_IDS, RECIPES } from '../data/recipes.ts';
import type { ProductId } from '../data/recipes.ts';
import { K } from '../data/constants.ts';
import { netIncome } from './ledger.ts';
import { newGame } from './state.ts';
import type { GameState } from './state.ts';
import { addFeature, automate, build, configure, nextBuildCost, payTaxes, setAskOffset, upgrade } from './actions.ts';
import { isStore } from '../data/retail.ts';
import { shelfStockCost } from './economy.ts';
import type { Site } from './actions.ts';
import { growTenure, landError, upgradeLandCost } from './land.ts';
import { suitedDistricts } from '../data/land.ts';
import { featureFits, featureSlots, bestCityFor, normalCrew, normalMachines, automationCost, automationOf, complexity, creditAvailable, estimate, founderNetWorth, shellCost, upgradeCost } from './company.ts';
import { wholeLine } from './paying.ts';
import { advanceTick } from './tick.ts';
import { isCrop, isExtraction } from './physical.ts';

export type Strategy = (s: GameState) => void;

export interface BotResult {
  name: string;
  /** Founder net worth at tick 0 and at the end of each year, in cents. */
  netWorth: number[];
  /** Net income per year, in cents. */
  yearlyIncome: number[];
  facilities: number;
  cuRatio: number;
  maxOverdraft: number;
  invested: number;
  /** Compound annual growth of founder net worth. */
  cagr: number;
  state: GameState;
}

/** Money a bot wants on hand before building: the building, plus stock for the shelves if it is a store. */
function buildNeed(s: GameState, recipe: ProductId, city?: number, site?: Site): number {
  return Math.round(nextBuildCost(s, recipe, city, site) / (1 - K.restoreCostShareOfCapex)) + (isStore(recipe) ? Math.round(shelfStockCost(recipe) * 1.5) : 0);
}
/** What one more level costs with the land it needs. */
function growCost(s: GameState, f: GameState['facilities'][number]): number { return upgradeCost(s, f) + upgradeLandCost(s, f); }
/** Cash the bot is ready to spend: what is left after taxes owed and a month of running costs. */
function freeCash(s: GameState, useCredit: boolean): number {
  const owed = -(s.ledger.taxesPayable + s.ledger.taxesDuePriorYear);
  return s.ledger.cash - owed - 25_000_00 + (useCredit ? creditAvailable(s) * 0.8 : 0);
}
/** Where a building stands and how it holds its land, for estimates of what it earns. */
function siteOf(f: GameState['facilities'][number]): Site { return f.land ? { district: f.land.district, tenure: growTenure(f) } : {}; }
/** The ways to put a building up in a city: every district that suits it, on bought or on rented land. */
function sitesFor(s: GameState, recipe: ProductId, city: number): Site[] {
  return suitedDistricts(recipe).flatMap((district) => (['buy', 'rent'] as const).map((tenure) => ({ district, tenure }))).filter((x) => !landError(s, city, x.district, x.tenure));
}
/** Bots stop expanding when the build preview falls under this after-tax return. */
const HURDLE = 0.1;
const settleTaxes: Strategy = (s) => {
  if (s.ledger.taxesDuePriorYear < 0 && s.tax.graceTicksLeft <= 2) payTaxes(s, wholeLine(s));
};

function unsoldWeeks(s: GameState, id: ProductId): number {
  const h = s.inv[id];
  const fl = s.flows[id];
  if (!h || h.qty <= 0) return 0;
  // A building stopped by unsold stock makes nothing, so there is no week's output to count the stock in: it has piled up.
  if (!fl || fl.produced <= 0) return s.facilities.some((f) => f.recipe === id && f.lastNote.startsWith('Limited by unsold')) ? 99 : 0;
  return h.qty / fl.produced;
}
/** Simple price follower: cut the ask when stock piles up, raise it back when it clears. */
const repriceOutputs: Strategy = (s) => {
  for (const f of s.facilities) {
    const p = s.policy[f.recipe];
    if (!p || p.pendingAskOffset !== null) continue;
    const weeks = unsoldWeeks(s, f.recipe);
    const util = f.lastUtil;
    if ((weeks > 2 || (!RECIPES[f.recipe].storable && util < 0.9 && f.lastNote.startsWith('Limited'))) && p.askOffset > -0.3)
      setAskOffset(s, f.recipe, p.askOffset - 0.03);
    else if (weeks < 0.5 && util > 0.97 && p.askOffset < 0) setAskOffset(s, f.recipe, p.askOffset + 0.01);
  }
};

export const strategies = {
  /** One facility, never expands. Measures the stand-alone economics of a recipe. */
  standalone(recipe: ProductId, at = 0): Strategy {
    return (s) => {
      // `at` lets the building go up in a world that has already run for some years.
      if (s.tick === at) build(s, recipe, undefined, wholeLine(s));
      settleTaxes(s);
      repriceOutputs(s);
    };
  },
  /** Keeps building copies of one recipe whenever cash allows. */
  horizontal(recipe: ProductId, useCredit = false): Strategy {
    return (s) => {
      settleTaxes(s);
      repriceOutputs(s);
      if (freeCash(s, useCredit) >= buildNeed(s, recipe) && estimate(s, recipe, 1, 100, true, 0, bestCityFor(s, recipe)).roic > HURDLE) build(s, recipe, undefined, wholeLine(s));
    };
  },
  /** Builds a chain in order, then repeats it. */
  vertical(chain: ProductId[], useCredit = false): Strategy {
    let i = 0;
    return (s) => {
      settleTaxes(s);
      repriceOutputs(s);
      const r = chain[i % chain.length];
      if (freeCash(s, useCredit) >= buildNeed(s, r) && build(s, r, undefined, wholeLine(s)) === null) i++;
    };
  },
  /** Always buys whatever the build preview says has the best return. */
  greedy(useCredit = false, allow: (id: ProductId) => boolean = () => true): Strategy {
    return (s) => {
      settleTaxes(s);
      repriceOutputs(s);
      if (s.tick % 4 !== 0) return;
      const cash = freeCash(s, useCredit);
      let best: ProductId | null = null;
      let bestRoic = 0.04;
      for (const id of ALL_PRODUCT_IDS) {
        // The shell alone rules out most of them, before the slower look for the best city.
        if (!allow(id) || shellCost(id, 1, s.facilities.length + 1) > cash) continue;
        const city = bestCityFor(s, id);
        if (buildNeed(s, id, city) > cash) continue;
        const e = estimate(s, id, 1, 100, true, 0, city);
        if (e.roic > bestRoic) { bestRoic = e.roic; best = id; }
      }
      if (best) build(s, best, undefined, wholeLine(s));
    };
  },
  /** One site, grown by levels and extra Employees instead of new sites. */
  tall(recipe: ProductId, useCredit = false): Strategy {
    return (s) => {
      settleTaxes(s);
      repriceOutputs(s);
      if (s.tick === 0) { build(s, recipe, undefined, wholeLine(s)); return; }
      const f = s.facilities[0];
      if (!f || f.buildTicksLeft > 0) return;
      const e = estimate(s, recipe, f.level, f.staffPct, false, 0, f.city);
      if (e.roic < HURDLE) return;
      if (f.staffPct < 130 && f.lastUtil > 0.95 && s.tick % 12 === 0) configure(s, f.id, { staffPct: f.staffPct + 10 });
      else if (f.staffPct >= 130 && f.lastUtil > 0.95 && freeCash(s, useCredit) >= growCost(s, f)) upgrade(s, f.id, wholeLine(s));
    };
  },
  /**
   * Stand-in for an attentive player. Each month it compares by estimated return every new build, in each district that
   * suits it and on bought or rented land, and every level upgrade and automation step, and takes the best one above the
   * hurdle. It also moves each building's Employees toward the staffing that pays best for what it can actually sell.
   */
  manager(useCredit = true, allow: (id: ProductId) => boolean = () => true): Strategy {
    return (s) => {
      settleTaxes(s);
      repriceOutputs(s);
      if (s.tick % 4 !== 0) return;
      for (const f of s.facilities) {
        if (f.buildTicksLeft > 0) continue;
        const now = estimate(s, f.recipe, f.level, f.staffPct, false, automationOf(f), f.city, undefined, siteOf(f)).pretax;
        // A maker with idle hours has more crew than sales. A store does not: its trade follows its open shelf space, so fewer
        // people sell less and leave it as idle as before. Its crew is judged by the estimate alone.
        const store = isStore(f.recipe);
        if (!store && f.lastUtil < 0.9 && f.staffPct > 40) configure(s, f.id, { staffPct: f.staffPct - 10 });
        else if (f.staffPct > 40 && estimate(s, f.recipe, f.level, f.staffPct - 10, false, automationOf(f), f.city, undefined, siteOf(f)).pretax > now) configure(s, f.id, { staffPct: f.staffPct - 10 });
        else if ((store || f.lastUtil > 0.95) && estimate(s, f.recipe, f.level, f.staffPct + 10, false, automationOf(f), f.city, undefined, siteOf(f)).pretax > now) configure(s, f.id, { staffPct: f.staffPct + 10 });
      }
      const cash = freeCash(s, useCredit);
      let bestRoic = K.roicAtSimplest * 0.5; // hurdle: half the target return
      let act: (() => void) | null = null;
      for (const id of ALL_PRODUCT_IDS) {
        // The shell alone rules out most of them, before the slower look for the best city.
        if (!allow(id) || shellCost(id, 1, s.facilities.length + 1) > cash) continue;
        const city = bestCityFor(s, id);
        for (const site of sitesFor(s, id, city)) {
          if (buildNeed(s, id, city, site) > cash) continue;
          const e = estimate(s, id, 1, 100, true, 0, city, undefined, site);
          if (e.roic > bestRoic) { bestRoic = e.roic; act = () => build(s, id, city, { ...site, ...wholeLine(s) }); }
        }
      }
      for (const f of s.facilities) {
        if (f.buildTicksLeft > 0 || f.lastUtil < 0.95) continue;
        const cost = growCost(s, f);
        if (cost > cash) continue;
        const gain = estimate(s, f.recipe, f.level + 1, f.staffPct, false, 0, f.city, undefined, siteOf(f)).afterTax - estimate(s, f.recipe, f.level, f.staffPct, false, 0, f.city, undefined, siteOf(f)).afterTax;
        const roic = (gain * K.ticksPerYear) / cost;
        if (roic > bestRoic) { bestRoic = roic; act = () => upgrade(s, f.id, wholeLine(s)); }
      }
      for (const f of s.facilities) {
        if (f.buildTicksLeft > 0 || automationOf(f) >= K.automationMaxLevel) continue;
        const cost = automationCost(f.recipe, f.level);
        if (cost > cash) continue;
        const a = automationOf(f);
        const gain = estimate(s, f.recipe, f.level, f.staffPct, false, a + 1, f.city, undefined, siteOf(f)).afterTax - estimate(s, f.recipe, f.level, f.staffPct, false, a, f.city, undefined, siteOf(f)).afterTax;
        const roic = (gain * K.ticksPerYear) / cost;
        if (roic > bestRoic) { bestRoic = roic; act = () => automate(s, f.id, wholeLine(s)); }
      }
      if (act) act();
    };
  },
  /**
   * Stand-in for a founder who plays for skill. Each month it adds the best-paying building or level that still fits
   * under the Complexity cap, one project at a time, and only while a month of materials and wages for everything it
   * runs stays in the bank. Wrapped in `rideCap`, it then holds the edge of the cap with crew size.
   */
  founder(allow: (id: ProductId) => boolean = () => true): Strategy {
    return (s) => {
      settleTaxes(s);
      repriceOutputs(s);
      if (s.tick % 4 !== 0 || s.facilities.some((f) => f.buildTicksLeft > 0)) return;
      const weekly = (e: { materials: number; wages: number }) => e.materials + e.wages;
      const running = s.facilities.reduce((a, f) => a + weekly(estimate(s, f.recipe, f.level, f.staffPct, false, automationOf(f), f.city, undefined, siteOf(f))), 0);
      const owed = -(s.ledger.taxesPayable + s.ledger.taxesDuePriorYear);
      // Credit is for a shortfall, not for building: only a third of the line counts as money to spend.
      const spare = (more: number) => s.ledger.cash - owed - 25_000_00 - K.ticksPerMonth * (running + more) + creditAvailable(s) / 3;
      // Extra crew taken on to hold the cap makes way for a real project: room is judged at normal crews.
      const padded = s.facilities.filter((f) => f.staffPct > 100);
      const atNormal = <T>(fn: () => T): T => {
        const was = padded.map((f) => f.staffPct);
        for (const f of padded) f.staffPct = 100;
        try { return fn(); } finally { padded.forEach((f, i) => { f.staffPct = was[i]; }); }
      };
      const room = (recipe: ProductId, crew: number) => atNormal(() => complexity(s, { recipe, level: 1, crew }).ratio <= 1);
      let bestRoic = HURDLE * 0.8;
      let act: (() => void) | null = null;
      for (const id of ALL_PRODUCT_IDS) {
        if (!allow(id) || shellCost(id, 1, s.facilities.length + 1) > spare(0) || !room(id, normalCrew(id, 1))) continue;
        const city = bestCityFor(s, id);
        for (const site of sitesFor(s, id, city)) {
          const e = estimate(s, id, 1, 100, true, 0, city, undefined, site);
          if (e.roic <= bestRoic || buildNeed(s, id, city, site) > spare(weekly(e))) continue;
          bestRoic = e.roic; act = () => build(s, id, city, { ...site, ...wholeLine(s) });
        }
      }
      for (const f of s.facilities) {
        if (f.lastUtil < 0.95 || !room(f.recipe, normalCrew(f.recipe, f.level + 1) - normalCrew(f.recipe, f.level))) continue;
        const now = estimate(s, f.recipe, f.level, f.staffPct, false, 0, f.city, undefined, siteOf(f)), then = estimate(s, f.recipe, f.level + 1, f.staffPct, false, 0, f.city, undefined, siteOf(f));
        const cost = growCost(s, f);
        const roic = ((then.afterTax - now.afterTax) * K.ticksPerYear) / cost;
        if (roic <= bestRoic || cost > spare(weekly(then) - weekly(now))) continue;
        bestRoic = roic; act = () => upgrade(s, f.id, wholeLine(s));
      }
      if (act) { for (const f of padded) configure(s, f.id, { staffPct: 100 }); act(); }
    };
  },
  /** Like horizontal, but never repairs anything and never trades a machine in: each runs until it breaks. */
  neglect(recipe: ProductId): Strategy {
    const inner = strategies.horizontal(recipe);
    return (s) => {
      inner(s);
      for (const f of s.facilities) { f.maintFloor = 0; f.replaceBelowQ = 0; }
    };
  },
  /** Like horizontal, but never pays the tax bill by hand. */
  taxDodger(recipe: ProductId): Strategy {
    return (s) => {
      repriceOutputs(s);
      if (s.ledger.cash - 25_000_00 >= buildNeed(s, recipe)) build(s, recipe, undefined, wholeLine(s));
    };
  },
};

/**
 * Wraps a strategy so the company sits at the edge of its Complexity cap, as a player chasing the reset bonus would:
 * once it is close, it adds or sheds Employees a step at a time to stay between the gate and the cap.
 */
export function rideCap(inner: Strategy, grow = true): Strategy {
  return (s) => {
    inner(s);
    const live = s.facilities.filter((f) => f.buildTicksLeft === 0 && !f.paused);
    // Extra crew is only worth its wages if it reaches the edge: where even full crews everywhere fall short, none is kept.
    if (!grow && live.length) {
      const was = live.map((f) => f.staffPct);
      for (const f of live) f.staffPct = Math.max(f.staffPct, K.staffPeakRatio * 100);
      const reach = complexity(s).ratio;
      live.forEach((f, i) => { f.staffPct = was[i]; });
      if (reach < K.resetGateRatio) { for (const f of live) if (f.staffPct > 100) configure(s, f.id, { staffPct: 100 }); return; }
    }
    for (let i = 0; i < 40 && live.length; i++) {
      const r = complexity(s).ratio;
      if (r < 0.6 || (r >= K.resetGateRatio + 0.01 && r <= 1)) break;
      const up = r < 1;
      // Staff up where staffing is leanest, and cut where it is fullest.
      const f = [...live].sort((a, b) => (up ? a.staffPct - b.staffPct : b.staffPct - a.staffPct))[0];
      const next = f.staffPct + (up ? 5 : -5);
      if (next > K.staffPeakRatio * 100 || next < 60) break;
      configure(s, f.id, { staffPct: next });
    }
    // With every crew full and still short of the edge, grow the cheapest building one level if the money is there.
    if (grow && live.length && complexity(s).ratio < K.resetGateRatio && complexity(s).ratio >= 0.6) {
      const f = [...live].sort((a, b) => growCost(s, a) - growCost(s, b))[0];
      if (freeCash(s, true) >= growCost(s, f)) upgrade(s, f.id, wholeLine(s));
    }
  };
}

export function runBot(name: string, strategy: Strategy, ticks: number, opts: { seed?: number; personalCash?: number; injection?: number; expertise?: number; spans?: number; autoCredit?: number } = {}): BotResult {
  const s = newGame(opts.seed ?? 1, { ...opts, stockBySales: true });
  const start = founderNetWorth(s);
  const netWorth = [start];
  const yearlyIncome: number[] = [];
  let lastIncome = 0;
  let maxOverdraft = 0;
  for (let t = 0; t < ticks; t++) {
    strategy(s);
    // A bot keeps every building at its normal machine set, bought within whatever is on offer.
    for (const f of s.facilities) if (f.machines) f.machineWant = Math.max(f.machineWant ?? 0, normalMachines(f.recipe, f.level));
    // A maker of household goods ships to homes as soon as it can pay for the upgrade.
    for (const f of s.facilities) if (f.features && f.buildTicksLeft === 0 && featureFits(f.recipe, 'shipHome') && !f.features.some((x) => x.id === 'shipHome') && f.features.length < featureSlots(f.level)) addFeature(s, f.id, 'shipHome', undefined, wholeLine(s));
    // And looks after the land: soil is held where it was found, and a mine orders its next deposit in good time.
    for (const f of s.facilities) { if (isCrop(f.recipe)) f.soilFloor ??= f.site; if (isExtraction(f.recipe)) f.autoProspect ??= true; }
    advanceTick(s);
    maxOverdraft = Math.max(maxOverdraft, -s.ledger.overdraft);
    if (s.tick % K.ticksPerYear === 0) {
      netWorth.push(founderNetWorth(s));
      const ni = netIncome(s.ledger);
      yearlyIncome.push(ni - lastIncome);
      lastIncome = ni;
    }
  }
  const end = founderNetWorth(s);
  const years = ticks / K.ticksPerYear;
  return {
    name, netWorth, yearlyIncome, facilities: s.facilities.length, cuRatio: complexity(s).ratio, maxOverdraft,
    invested: s.personal.invested, cagr: end > 0 && start > 0 ? Math.pow(end / start, 1 / years) - 1 : -1, state: s,
  };
}
