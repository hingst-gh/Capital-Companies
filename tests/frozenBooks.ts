/** For proving that nothing writes to the books of closed months, which `trialWorld` shares between a world and its copies. */
import * as E from '../src/engine/index.ts';
import type { GameState } from '../src/engine/index.ts';

const freeze = (x: unknown): void => { if (typeof x === 'object' && x !== null && !Object.isFrozen(x)) { Object.freeze(x); Object.values(x).forEach(freeze); } };
/** From here on a write to any figure of a closed month of any company throws. The list of months and its entries stay open: every copy has its own. */
export const freezeBooks = (s: GameState): void => { for (const c of E.companiesOf(s)) for (const h of c.history) Object.values(h).forEach(freeze); };
/** How many figures are frozen. */
export const frozenFigures = (s: GameState): number => { const count = (x: unknown): number => (typeof x === 'object' && x !== null ? (Object.isFrozen(x) ? Object.values(x).reduce((a: number, v) => a + count(v), 0) : -1e9) : 1); return E.companiesOf(s).reduce((a, c) => a + c.history.reduce((b, h) => b + Object.values(h).reduce((d: number, v) => d + count(v), 0), 0), 0); };
