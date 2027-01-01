/** Each player's own view, kept ready between requests. Working one out takes the whole world; checking that it still holds takes one small query. */
import { createHash } from 'node:crypto';
import { playerView } from '../views/index.ts';
import type { PlayerView } from '../views/index.ts';
import type { Reader } from './reader.ts';

/** `refused` names the waiting orders that would be refused as things stand. */
export interface MePage { view: PlayerView; refused: { id: number; name: string; reason: string }[] }
export interface Page { etag: string; body: string }
/** A player's page, and the last week it knows of. */
export interface PlayerPage extends Page { tick: number }
/** An answer as text, with a tag that is the same whenever the text is. */
export function pageOf(content: unknown): Page {
  const body = JSON.stringify(content);
  return { body, etag: `"${createHash('sha256').update(body).digest('base64url')}"` };
}
/** How many players' views are kept. The one that was asked for longest ago goes first. */
const MAX_PAGES = 200;

/** Gives a function from a company to its page, or null when the world has no such company. */
export function mePages(reader: Reader, maxPages = MAX_PAGES): (companyId: string) => Promise<PlayerPage | null> {
  const pages = new Map<string, PlayerPage & { mark: string }>();
  return async (companyId) => {
    const had = pages.get(companyId);
    if (had && had.mark === await reader.mark(companyId)) {
      pages.delete(companyId); pages.set(companyId, had); // now the last to go
      return had;
    }
    const mine = await reader.mine(companyId);
    if (!mine) return null;
    const content: MePage = { view: playerView(mine.published, mine.staged.company, mine.rejoining, mine.staged, mine.next), refused: mine.staged.refused.map(({ seq, type, error }) => ({ id: seq, name: type, reason: error })) };
    const page = { mark: mine.mark, tick: content.view.tick, ...pageOf(content) };
    pages.delete(companyId); pages.set(companyId, page);
    if (pages.size > maxPages) pages.delete(pages.keys().next().value!);
    return page;
  };
}
