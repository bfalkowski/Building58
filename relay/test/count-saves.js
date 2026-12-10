// Preloaded into a test relay with NODE_OPTIONS=--require: appends the name of each state file the relay saves to the file SAVE_LOG.
'use strict';
const fs = require('fs');
const path = require('path');
require('../store.ts').onSave((file) => fs.appendFileSync(process.env.SAVE_LOG, path.basename(file) + '\n'));
