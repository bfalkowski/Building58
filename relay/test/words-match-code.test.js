// The words and the code agree. Settings: each setting in relay/config.js has one row in the tab tables
// of docs/manual/settings.html with the same label, default, range, variable and meaning, and each row
// there is a setting. A row for something the settings file does not hold has class="kept".
// To fix a failure, change the row in the manual, or the setting in config.js, until the message goes.
// The *Model and *Skills settings have one row for all roles, "Each role", which is class="kept".
// The manual's Meaning is the first sentences of the setting's what text, word for word, minus any
// sentence that starts with See.
'use strict';
const fs = require('fs');
const path = require('path');
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const { execFileSync } = require('child_process');
const EMPTY = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'words-')), 'settings.json');
fs.writeFileSync(EMPTY, '{}');
process.env.RELAY_SETTINGS_FILE = EMPTY;
const config = require('../config.js');

const PAGE = path.join(__dirname, '..', '..', 'docs', 'manual', 'settings.html');
const MODEL_OR_SKILLS = /Model$|Skills$/;

const text = (html) => html.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const sentences = (s) => s.split(/(?<=\.)\s+/).filter(Boolean);
const defaultOf = (s) => (s.kind === 'bool' ? (s.def ? 'on' : 'off') : s.def + (s.unit ? ' ' + s.unit : ''));
const rangeOf = (s) => (s.kind === 'bool' ? 'on or off' : s.min + ' to ' + s.max);

function rows(html) {
  const part = html.slice(html.indexOf('<h3 id="tab-'), html.indexOf('<h2 id="relay">'));
  const out = [];
  for (const m of part.matchAll(/<tr( class="kept")?>(.*?)<\/tr>/g)) {
    const cells = [...m[2].matchAll(/<td[^>]*>(.*?)<\/td>/g)].map((c) => c[1]);
    if (cells.length !== 5) continue;
    out.push({ kept: Boolean(m[1]), label: text(cells[0]), def: text(cells[1]), range: text(cells[2]), env: text(cells[3]), meaning: text(cells[4]) });
  }
  return out;
}

function problems(html, settings) {
  const bad = [];
  const found = rows(html);
  const byLabel = new Map();
  for (const r of found) {
    if (r.kept) continue;
    if (byLabel.has(r.label)) bad.push('the manual has two rows for ' + r.label);
    byLabel.set(r.label, r);
  }
  const labels = new Set(settings.map((s) => s.label));
  for (const r of found) {
    if (r.kept && labels.has(r.label)) bad.push(r.label + ' is a setting, so its row cannot be class="kept"');
    if (!r.kept && !labels.has(r.label)) bad.push('the manual has a row for ' + r.label + ', which is no setting in relay/config.js');
  }
  for (const s of settings.filter((x) => !MODEL_OR_SKILLS.test(x.name))) {
    const r = byLabel.get(s.label);
    if (!r) { bad.push(s.name + ' (' + s.label + ') has no row in docs/manual/settings.html'); continue; }
    const def = defaultOf(s);
    const derived = typeof s.defFor === 'function';
    if (r.def !== def && !(derived && r.def.startsWith(def + ' '))) bad.push(s.label + ': the manual says the default is "' + r.def + '", the code says "' + def + '"');
    if (r.range !== rangeOf(s)) bad.push(s.label + ': the manual says the range is "' + r.range + '", the code says "' + rangeOf(s) + '"');
    if (r.env !== (s.env || 'none')) bad.push(s.label + ': the manual says the variable is "' + r.env + '", the code says "' + (s.env || 'none') + '"');
    const said = sentences(r.meaning).filter((x) => !x.startsWith('See '));
    const first = sentences(s.what).slice(0, said.length);
    if (!said.length || said.join(' ') !== first.join(' ')) bad.push(s.label + ': the manual says "' + said.join(' ') + '", which is not how its text in relay/config.js starts: "' + first.join(' ') + '"');
  }
  return bad;
}

const html = () => fs.readFileSync(PAGE, 'utf8');

test('every setting has a row in the manual with its default, range, variable and meaning, and each row is a setting', () => {
  assert.deepStrictEqual(problems(html(), config.SETTINGS), []);
});

test('the check fails on a setting with no row, a row with no setting, a wrong default, range, variable or meaning', () => {
  const one = config.SETTINGS.find((s) => s.name === 'wipLimit');
  const page = html();
  const row = (label) => page.split('\n').find((l) => l.includes('<span class="ui">' + label + '</span></td>'));
  const without = page.replace(row(one.label) + '\n', '');
  assert.deepStrictEqual(problems(without, config.SETTINGS), ['wipLimit (WIP limit) has no row in docs/manual/settings.html']);
  assert.deepStrictEqual(problems(page, config.SETTINGS.filter((s) => s.name !== one.name)), ['the manual has a row for WIP limit, which is no setting in relay/config.js']);
  const edit = (from, to) => page.replace(row(one.label), row(one.label).replace(from, to));
  assert.match(problems(edit('3 tasks', '4 tasks'), config.SETTINGS)[0], /the default is "4 tasks", the code says "3 tasks"/);
  assert.match(problems(edit('1 to 10', '1 to 11'), config.SETTINGS)[0], /range is "1 to 11"/);
  assert.match(problems(edit('RELAY_WIP_LIMIT', 'RELAY_WIP'), config.SETTINGS)[0], /variable is "RELAY_WIP"/);
  assert.match(problems(edit('The most tasks', 'The least tasks'), config.SETTINGS)[0], /which is not how its text in relay\/config.js starts/);
  assert.deepStrictEqual(problems(page.replace(row(one.label), row(one.label).replace('<tr>', '<tr class="kept">')), config.SETTINGS),
    ['WIP limit is a setting, so its row cannot be class="kept"', 'wipLimit (WIP limit) has no row in docs/manual/settings.html']);
});

test('a saved setting does not change the defaults the check reads', () => {
  const saved = path.join(path.dirname(EMPTY), 'trust-3.json');
  fs.writeFileSync(saved, JSON.stringify({ pmTrust: 3 }));
  const code = "const c = require('./relay/config.js'); console.log(JSON.stringify([c.get('pmSortHours'), c.SETTINGS.find((s) => s.name === 'pmSortHours').def]))";
  const out = execFileSync(process.execPath, ['-e', code], { cwd: path.join(__dirname, '..', '..'), env: { ...process.env, RELAY_SETTINGS_FILE: saved } });
  assert.deepStrictEqual(JSON.parse(out), [6, 0]);
  assert.deepStrictEqual(problems(html(), config.SETTINGS), []);
});
