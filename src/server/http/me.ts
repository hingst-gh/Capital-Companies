/** Each player's own view, kept ready between requests. Working one out takes the whole world; checking that it still holds takes one small query. */
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { worldOf } from '../../engine/realm.ts';
import type { World } from '../../engine/realm.ts';
import { playerView, publicView } from '../views/index.ts';
import type { PlayerView } from '../views/index.ts';
import type { Played } from '../views/played.ts';
import type { Reader } from './reader.ts';

/** `refused` names the waiting orders that would be refused as things stand. */
export interface MePage { view: PlayerView; refused: { id: number; name: string; reason: string }[] }
export interface Page { etag: string; body: string; /** The body packed, once somebody has asked for it that way. */ packed?: Buffer<ArrayBuffer> }
/** A player's page, and the last week it knows of. */
export interface PlayerPage extends Page { tick: number }
/** An answer as text, with a tag that is the same whenever the text is. */
export const pageOf = (content: unknown): Page => tagged(JSON.stringify(content));
export function tagged(body: string): Page {
  return { body, etag: `"${createHash('sha256').update(body).digest('base64url')}"` };
}
/** The page for a browser that can unpack it: a player's is a quarter of the size then. Packing harder takes twice as long and saves a twentieth. */
export const packedOf = (page: Page): Buffer<ArrayBuffer> => (page.packed ??= gzipSync(page.body, { level: 3 }));
/** How many players' views are kept. The one that was asked for longest ago goes first. */
const MAX_PAGES = 200;

/** Gives a function from a company to its page, or null when the world has no such company. */
export function mePages(reader: Reader, maxPages = MAX_PAGES): (companyId: string) => Promise<PlayerPage | null> {
  const pages = new Map<string, PlayerPage & { mark: string }>();
  /** What everybody sees of a published world, worked out once for all who come for it. Nothing may change such a world, and it goes when the world does. */
  const shared = new WeakMap<World, { view: ReturnType<typeof publicView>; text: string }>();
  const publicOf = (w: World, played: Played) => { let v = shared.get(w); if (!v) { const view = publicView(w, played); shared.set(w, v = { view, text: JSON.stringify(view) }); } return v; };
  return async (companyId) => {
    const had = pages.get(companyId);
    if (had && had.mark === await reader.mark(companyId)) {
      pages.delete(companyId); pages.set(companyId, had); // now the last to go
      return had;
    }
    const mine = await reader.mine(companyId);
    if (!mine) return null;
    const all = publicOf(worldOf(mine.published), mine.played), view = playerView(mine.published, mine.staged.company, mine.rejoining, mine.staged, mine.next, all.view);
    const page = { mark: mine.mark, tick: view.tick, ...tagged(pageText({ view, refused: mine.staged.refused.map(({ seq, type, error }) => ({ id: seq, name: type, reason: error })) }, all.text)) };
    pages.delete(companyId); pages.set(companyId, page);
    if (pages.size > maxPages) pages.delete(pages.keys().next().value!);
    return page;
  };
}
/** The same text as `JSON.stringify(page)`. What all players share is most of it and comes last in a view, and its text is there already. */
export function pageText({ view, refused }: MePage, shared: string): string {
  const { tick, date, me } = view;
  return `{"view":${JSON.stringify({ tick, date, me }).slice(0, -1)},${shared.slice(1)},"refused":${JSON.stringify(refused)}}`;
}
