/** All pages. The order of the walk through them is `WALK` in `walk.ts`; here it only matters for windows, where the first that fits wins. */
import type { HelpPage } from '../types.ts';
import { BRIEF } from './brief.ts';
import { FIN } from './fin.ts';
import { ME } from './me.ts';
import { MKTS } from './mkts.ts';
import { OPS } from './ops.ts';
import { OTHER } from './other.ts';
import { WELCOME } from './welcome.ts';

export { WELCOME };
export const PAGES: HelpPage[] = [...BRIEF, ...OPS, ...MKTS, ...FIN, ...ME, ...OTHER];
export const pageOf = (key: string): HelpPage | undefined => PAGES.find((p) => p.key === key);
