/** What this browser remembers about signing in here. None of it says who the player is. */
export interface Device {
  /** Somebody has signed in here before. */
  known: boolean;
  /** The fingerprint or face sign-in that was added in this browser, by the server's id. */
  passkey: string | null;
  /** Accounts that were asked to add one, by the time they joined: that tells them apart without naming anybody. */
  asked: string[];
}
// Keeps the game's working title on purpose, so stored games and settings survive the rename.
const KEY = 'capital-companies-live-door-v1';
const NONE: Device = { known: false, passkey: null, asked: [] };
export function loadDevice(): Device {
  try { return { ...NONE, ...(JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Device>) }; } catch { return NONE; }
}
export function saveDevice(patch: Partial<Device>): void {
  try { localStorage.setItem(KEY, JSON.stringify({ ...loadDevice(), ...patch })); } catch { /* storage may be unavailable */ }
}
