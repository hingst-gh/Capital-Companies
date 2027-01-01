/** The live game: the same look as the sandbox, with the server in place of the engine. */
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { createClient } from './client.ts';
import './live.css';
import './desktop.css';
import { createStore } from './store.ts';

const { VITE_API, VITE_DEV_ACCOUNT, VITE_DEV_SIGN_IN } = import.meta.env as Record<string, string | undefined>;
const client = createClient({ base: VITE_API || 'http://localhost:8787' });
createRoot(document.getElementById('root')!).render(<App client={client} store={createStore(client)} firstAccount={VITE_DEV_ACCOUNT || ''} devAlways={VITE_DEV_SIGN_IN === '1'} />);
