// Preloaded into a test relay with NODE_OPTIONS=--require: appends the name of each state file the relay saves to the file SAVE_LOG.
import fs from 'fs';
import path from 'path';
import { onSave } from '../store.ts';
onSave((file) => fs.appendFileSync(process.env.SAVE_LOG, path.basename(file) + '\n'));
