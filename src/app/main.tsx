import { createRoot } from 'react-dom/client';
import './app.css';
import { App } from './App.tsx';
import { openGame } from './device.ts';
import type { GameState } from '../engine/index.ts';

declare global {
  interface Window { claude?: { hot?: { snapshot(f: () => unknown): void; ready?(f: (d: unknown) => void): void; data?: unknown } } }
}
const start = (data: unknown) => {
  const saved = (data as { game?: GameState } | null)?.game ?? null;
  const { game, refused, notice } = openGame(saved);
  createRoot(document.getElementById('root')!).render(refused
    ? <div className="app"><p className="amber" role="alert" style={{ padding: 16 }}>{refused}. It is still on this device, unchanged.</p></div>
    : <App opened={game} notice={notice} />);
};
const hot = window.claude?.hot;
if (hot?.ready) hot.ready(start);
else start(hot?.data ?? {});
