// Which PRs the nightly Exhibit run checks (.github/workflows/exhibit.yml). A plain function with no side
// effects, so the tests run it without GitHub. See docs/manual/roles.html#exhibit.
//
//   plan({ prs, stored, now, hours, max, minPr }) -> { picked: [{ pr, head }], waiting }
//
// prs is the list from gh pr list --json number,headRefOid,state,isCrossRepository,updatedAt. stored is the
// paths on the exhibit-data branch under prs/, such as prs/12/<head sha>.json. A PR is checked when it comes
// from a branch of this repo (a fork's code never runs here), its number is minPr or more, and it has no stored
// exhibit for its head yet. A merged PR is checked whenever that is so, however long ago it merged, so a night
// that failed or ran over the cap is made up on a later night. An open PR is checked only when it was updated in
// the last hours, because its head still moves. At most max PRs go in one night, the newest first, so the cost
// has a ceiling, and waiting counts the ones that did not fit. As a command it reads the PR list on stdin, takes
// --hours, --max, --min-pr and --stored FILE, and prints { prs, waiting } as JSON on one line.
'use strict';
const fs = require('fs');

const SHA = /^[0-9a-f]{40}$/;

function plan({ prs, stored, now, hours, max, minPr }) {
  const have = new Set(stored || []);
  const since = now - hours * 3600 * 1000;
  const due = (prs || [])
    .filter((p) => p && Number.isInteger(p.number) && p.number >= (minPr || 1) && SHA.test(p.headRefOid || ''))
    .filter((p) => p.state === 'OPEN' || p.state === 'MERGED')
    .filter((p) => p.isCrossRepository === false)
    .filter((p) => p.state === 'MERGED' || Date.parse(p.updatedAt) >= since)
    .filter((p) => !have.has('prs/' + p.number + '/' + p.headRefOid + '.json'))
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  return { picked: due.slice(0, max).map((p) => ({ pr: p.number, head: p.headRefOid })), waiting: Math.max(0, due.length - max) };
}

function number(value, name) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) { console.error('--' + name + ' must be a whole number of 1 or more, not "' + value + '".'); process.exit(2); }
  return n;
}

function main(argv) {
  const arg = (name, fallback) => { const i = argv.indexOf('--' + name); return i < 0 ? fallback : argv[i + 1]; };
  const hours = number(arg('hours', '48'), 'hours');
  const max = number(arg('max', '30'), 'max');
  const minPr = number(arg('min-pr', '1'), 'min-pr');
  const file = arg('stored', '');
  const stored = file ? fs.readFileSync(file, 'utf8').split('\n').map((l) => l.trim()).filter(Boolean) : [];
  const prs = JSON.parse(fs.readFileSync(0, 'utf8') || '[]');
  const { picked, waiting } = plan({ prs, stored, now: Date.now(), hours, max, minPr });
  console.log(JSON.stringify({ prs: picked, waiting }));
}

if (require.main === module) main(process.argv.slice(2));
module.exports = { plan };
