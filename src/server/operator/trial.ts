/** Trying a change on copies of a world in memory, and saying who gains and who loses by it (`src/ops/who.ts`). Reads nothing and writes nothing but what it is given. */
import { K } from '../../data/constants.ts';
import { F } from '../../data/finance.ts';
import { LAND } from '../../data/land.ts';
import { RECIPES } from '../../data/recipes.ts';
import { TRANSPORT } from '../../data/transport.ts';
import type { GameState } from '../../engine/state.ts';
import { tuning } from '../../ops/compare.ts';
import type { TuningChange } from '../../ops/compare.ts';
import { whoGains } from '../../ops/who.ts';
import { planRebalance, rebalanceStep } from '../tick/rebalance.ts';
import type { RebalancePlan } from '../tick/rebalance.ts';
import { restartEconomy } from './economy.ts';

const TABLES: Record<string, object> = { K, F, LAND, TRANSPORT, RECIPES };
export interface Setting { text: string; table: string; path: string[]; value: number }
/** Reads `K.taxRate=0.2`. Gives a sentence when there is no such number. */
export function settingOf(text: string): Setting | string {
  const [, table = '', rest = '', number = ''] = /^([A-Z]+)\.([\w.]+)=(-?\d+(?:\.\d+)?(?:e[+-]?\d+)?)$/i.exec(text) ?? [], path = rest.split('.');
  if (!Object.hasOwn(TABLES, table)) return `--set takes <table>.<name>=<number>, with a table of ${Object.keys(TABLES).join(', ')}: not "${text}"`;
  let at: unknown = TABLES[table];
  for (const key of path) at = typeof at === 'object' && at !== null && Object.hasOwn(at, key) ? (at as Record<string, unknown>)[key] : undefined;
  return typeof at === 'number' ? { text: `${table}.${rest} from ${at} to ${Number(number)}`, table, path, value: Number(number) } : `There is no number ${table}.${rest} in the settings`;
}
const applied = ({ table, path, value }: Setting): TuningChange => tuning(TABLES[table], (t) => {
  let at = t as Record<string, any>;
  for (const key of path.slice(0, -1)) at = at[key];
  at[path.at(-1)!] = value;
});

export interface Trial {
  weeks: number; /** Everybody, and every price. */ all?: boolean; settings?: Setting[];
  /** The command to try. A rebalance without a plan gets the one that `settings` ask for. */
  with?: { do: 'rebalance'; over: number; seed: number | null; plan?: RebalancePlan } | { do: 'reset economy'; seed: number | null };
}
export function tryOut(w: GameState, { weeks, all, settings = [], with: it }: Trial): string {
  let plan: RebalancePlan = {};
  return whoGains(w, {
    ticks: weeks, change: () => {}, also: settings.map(applied),
    start: (x) => { if (it?.do === 'reset economy') restartEconomy(x, it.seed); else if (it) plan = it.plan ?? planRebalance(x, it.seed); },
    each: (x, k) => { if (it?.do === 'rebalance' && k <= it.over) rebalanceStep(x, plan, k, it.over); },
  }, all).text;
}
