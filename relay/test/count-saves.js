// Preloaded into a test relay with BUN_OPTIONS=--preload: puts a store in use that appends the name of each state file the relay saves to the file SAVE_LOG.
import fs from 'fs';
import path from 'path';
import { use, inUse } from '../store.ts';
const inner = inUse();
use({ ...inner, save: (file, value, options) => { inner.save(file, value, options); fs.appendFileSync(process.env.SAVE_LOG, path.basename(file) + '\n'); } });
