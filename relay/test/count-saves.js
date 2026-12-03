// Preloaded into a test relay with NODE_OPTIONS=--require: appends the name of each state file the relay saves to the file SAVE_LOG.
'use strict';
const fs = require('fs');
const path = require('path');
const store = require('../store.js');
const save = store.save;
store.save = function (file) { fs.appendFileSync(process.env.SAVE_LOG, path.basename(file) + '\n'); return save.apply(this, arguments); };
