/** The game kept on this device: opened once when the page starts, with a backup made before an upgraded game can replace it. */
import * as E from '../engine/index.ts';
import type { GameState } from '../engine/index.ts';

// Keeps the game's working title on purpose, so stored games and settings survive the rename.
export const SAVE_KEY = 'capital-companies-sandbox-v1';
/** The last save made by an older version, as it was before its upgrade. The key keeps the game's working title on purpose, so stored games survive the rename. */
export const BACKUP_KEY = 'capital-companies-sandbox-backup';

/** `game` is null when there is none yet. With `refused` set nothing may be played, because playing would replace the save. */
export interface Opened { game: GameState | null; refused?: string; notice?: string }

/** Opens the game the page handed over, or else the one on the device. */
export function openGame(restored: GameState | null): Opened {
  let text: string | null = null, saved: GameState | null = null;
  try { text = localStorage.getItem(SAVE_KEY); saved = text ? (JSON.parse(text) as GameState | null) : null; } catch { /* no storage, or nothing readable in it */ }
  let notice: string | undefined;
  if (text && saved && (saved.schema ?? 0) < E.SAVE_SCHEMA) {
    try { localStorage.setItem(BACKUP_KEY, text); } catch { notice = 'No room to keep a backup of your game from before this update'; }
  }
  try {
    // The next save replaces the one on the device, so a newer one there is refused even when it is not the game being opened.
    if (saved) E.checkSchema(saved);
    const from = restored ?? saved, game = from && E.upgradeSave(from);
    return notice ? { game, notice } : { game };
  } catch (e) { return { game: null, refused: e instanceof E.SaveRefused ? e.message : E.DAMAGED_SAVE }; }
}
