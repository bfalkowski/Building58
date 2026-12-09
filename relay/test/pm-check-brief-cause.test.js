// T-519: the PM check brief tells the PM to check the cause a ticket names and to doubt a moved ticket's date.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { checkBrief } = require('../pm-check-brief.ts');

test('the check brief names the cause check and the moved ticket date', () => {
  const t = { id: '225', status: 'ready', title: 'A ticket', body: 'Do it.' };
  const text = checkBrief({ ticket: t, all: [t], rung: 1, cli: 'relay/ticket.js', minutes: 10 });
  assert.match(text, /cause it names, not only its symptom/);
  assert.match(text, /git log -S/);
  assert.match(text, /date of a ticket moved to GitHub as unknown/);
  assert.match(text, /history or origin/);
});
