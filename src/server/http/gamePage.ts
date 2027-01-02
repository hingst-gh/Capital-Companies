/** The game's page, for a test at the server's own address (`SERVE_GAME=1`). Otherwise the page is hosted elsewhere and nothing here is used. */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { tagged } from './me.ts';
import type { Page } from './me.ts';

/** Where `npm run build:live` puts it. In the image it is at the same place. */
export const GAME_PAGE = fileURLToPath(new URL('../../../dist-live/live.html', import.meta.url));
/** Reads the page and packs it once, as hard as it goes. Throws a sentence when it is not there. */
export function readGamePage(file = GAME_PAGE): Page {
  let html: string;
  try { html = readFileSync(file, 'utf8'); } catch { throw new Error(`SERVE_GAME is 1, but there is no page at ${file}. Build it: VITE_API=/ npm run build:live`); }
  return { ...tagged(html), packed: gzipSync(html, { level: 9 }) };
}
