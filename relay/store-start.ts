// Chooses the store at start (ticket 1526). Called by relay/server.ts in the worker, before the relay's modules load, so they all read
// from the store in use and load stays synchronous. RELAY_STORE says which: files (the default) or postgres. For postgres,
// RELAY_DATABASE_URL is the connection string, set in .env only. Both are read once here and then removed from the environment, so the
// sessions the relay starts do not inherit the connection string. A value other than files or postgres, postgres without Bun, without a
// connection string, or a database that cannot be reached, stops the start with a line that says why (never the connection string): the relay
// does not fall back to the files, since two stores in turn would fork the state. A switch back to files is RELAY_STORE=files (or none):
// the files are as they were at the import, see store-postgres.ts. databaseUrl() gives the relay's own code, in this process only, the connection
// string for the daily backup (relay/backup.ts), since the environment no longer holds it. storeName() says which store is in use, files or postgres, once start has run.
import { use } from './store.ts';

let kept = '';
let named: 'files' | 'postgres' = 'files';
const databaseUrl = () => kept;
const storeName = () => named;

type Opener = typeof import('./store-postgres.ts').open;
type Chosen = { name: 'files' | 'postgres'; url: string };

function choose(env: Record<string, string | undefined>): Chosen {
  const name = (env.RELAY_STORE || 'files').trim().toLowerCase();
  if (name !== 'files' && name !== 'postgres') throw new Error('RELAY_STORE is ' + JSON.stringify(name.slice(0, 40)) + ', but it must be files or postgres.');
  const url = (env.RELAY_DATABASE_URL || '').trim();
  if (name === 'postgres' && !url) throw new Error('RELAY_STORE is postgres, but RELAY_DATABASE_URL is not set. Put the connection string in .env.');
  return { name, url };
}

async function start(env: Record<string, string | undefined>, dir: string, open?: Opener) {
  const chosen = choose(env);
  delete env.RELAY_DATABASE_URL;
  if (chosen.name === 'files') { named = 'files'; return 'files'; }
  kept = chosen.url;
  if (!process.versions.bun && !open) throw new Error('RELAY_STORE is postgres, which runs on Bun only.');
  const opener = open || (await import('./store-postgres.ts')).open;
  try { use(await opener({ url: chosen.url, dir })); } catch (e) {
    throw new Error('Could not open the postgres store: ' + String(e && e.message ? e.message : e).split(chosen.url).join('[database]').replace(/\s+/g, ' ').slice(0, 300));
  }
  named = 'postgres';
  return 'postgres';
}

export { choose, start, databaseUrl, storeName };
