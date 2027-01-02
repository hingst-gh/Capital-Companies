/** The preview with sample data: the live app on a recording in place of the server. A page of its own, so that the live app holds none of this. */
import { createRoot } from 'react-dom/client';
import { App } from '../App.tsx';
import '../live.css';
import '../desktop.css';
import { createStore } from '../store.ts';
import { sampleClient } from './client.ts';
import previews from './data/previews.json?raw';
import ranks from './data/ranks.json?raw';
import statements from './data/statements.json?raw';
import world from './data/world.json?raw';
import './sample.css';

// A page inside another one may count as unsafe, and then the browser has no such function. Nothing is sent, so any id will do.
let ids = 0;
if (typeof crypto.randomUUID !== 'function') crypto.randomUUID = () => `00000000-0000-4000-8000-${String(++ids).padStart(12, '0')}`;

const client = sampleClient({ world: JSON.parse(world), statements: JSON.parse(statements), previews: JSON.parse(previews), ranks: JSON.parse(ranks) });
createRoot(document.getElementById('root')!).render(<><div className="sample-mark" role="note"><span>SAMPLE DATA</span></div><App client={client} store={createStore(client)} firstAccount="" devAlways={false} straightIn /></>);
