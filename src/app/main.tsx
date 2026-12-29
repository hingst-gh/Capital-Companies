import { createRoot } from 'react-dom/client';
import './app.css';
import { App } from './App.tsx';
import type { GameState } from '../engine/index.ts';

declare global {
  interface Window { claude?: { hot?: { snapshot(f: () => unknown): void; ready?(f: (d: unknown) => void): void; data?: unknown } } }
}
const start = (data: unknown) => {
  const saved = (data as { game?: GameState } | null)?.game ?? null;
  createRoot(document.getElementById('root')!).render(<App restored={saved} />);
};
const hot = window.claude?.hot;
if (hot?.ready) hot.ready(start);
else start(hot?.data ?? {});
