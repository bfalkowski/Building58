// docs/agents/ (issue-tracker.md, triage-labels.md, domain.md) tells the mattpocock skills to use ticket.ts and never gh. Every
// ticket.ts command the doc names must be one ticket.ts's own usage lists, so the doc cannot drift from it.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const REPO = path.join(__dirname, '..', '..');
const DIR = path.join(REPO, 'docs', 'agents');
const DOC = fs.readdirSync(DIR).filter((f) => f.endsWith('.md')).map((f) => fs.readFileSync(path.join(DIR, f), 'utf8')).join('\n');
const SOURCE = fs.readFileSync(path.join(REPO, 'relay', 'ticket.ts'), 'utf8');
const usage = SOURCE.split('\n').filter((l) => l.startsWith('//')).join('\n');
const named = [...new Set([...DOC.matchAll(/relay\/ticket\.ts ([a-z][a-z-]*)/g)].map((m) => m[1]))];

test('the doc names the ticket.ts commands the skills need', () => {
  for (const cmd of ['create', 'show', 'note', 'priority', 'order', 'blockers', 'close', 'not-needed', 'list']) {
    assert.ok(named.includes(cmd), 'the doc does not name ticket.ts ' + cmd);
  }
});

test('each ticket.ts command the doc names is in ticket.ts usage', () => {
  assert.ok(named.length > 0);
  for (const cmd of named) {
    assert.ok(new RegExp('ticket\\.ts ' + cmd + '\\b').test(usage), 'ticket.ts usage has no command ' + cmd);
  }
});

test('the doc sends no read or change through gh issue or gh label', () => {
  const lines = DOC.split('\n').filter((l) => /`[^`]*\bgh (issue|label)\b[^`]*`/.test(l));
  assert.deepStrictEqual(lines.filter((l) => !/never|not |no /i.test(l)), []);
});
