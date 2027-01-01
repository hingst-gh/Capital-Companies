/** All pages. The order of the walk through them is `WALK` in `walk.ts`; here it only matters for windows, where the first that fits wins. */
import type { HelpPage } from '../types.ts';
import { BRIEF } from './brief.ts';
import { DESK, WIDE_BRIEF } from './desk.ts';
import { FIN } from './fin.ts';
import { ME } from './me.ts';
import { MKTS } from './mkts.ts';
import { OPS } from './ops.ts';
import { OTHER } from './other.ts';
import { WELCOME } from './welcome.ts';

export { WELCOME };
/** The desk stands beside every page of the tabs. It is explained on the first page of each, so that NEXT does not go through it again and again. */
const DESKS: Record<string, HelpPage['steps']> = { brief: WIDE_BRIEF, 'ops/SITES': DESK, 'mkts/PRICES': DESK, 'fin/IS': DESK, 'me/WEALTH': DESK };
export const PAGES: HelpPage[] = [...BRIEF, ...OPS, ...MKTS, ...FIN, ...ME, ...OTHER].map((p) => (DESKS[p.key] ? { ...p, steps: [...p.steps, ...DESKS[p.key]] } : p));
export const pageOf = (key: string): HelpPage | undefined => PAGES.find((p) => p.key === key);
