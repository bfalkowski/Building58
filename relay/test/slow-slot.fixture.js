// Not a test file of the suite (relay/test/run.js runs only *.test.js). relay/test/browser-budget.test.js
// runs it with every browser slot held, to show a file's time limit does not run while it waits for a slot.
'use strict';
require('./browser/budget.js').hold();
const test = require('node:test');
test('runs once it has its slot', () => {});
