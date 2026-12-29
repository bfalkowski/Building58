// The state of the GitHub twin (relay/test/github-twin.ts, ticket 1359 part 3). GITHUB_TWIN_DIR holds state.json:
//   { self: "login", prs: [{ repo, number, title, state: "OPEN"|"MERGED"|"CLOSED", headRefName, baseRefName, body, labels: [name],
//     comments: [{ id, author, body }], statusCheckRollup: [{ name, status, conclusion }], ... }] }
// A scenario's test seeds it with seed() and reads the PR back with prOf() after the room acted on it. Nothing else holds PR state.
import fs from 'fs';
import path from 'path';

const file = (dir) => path.join(dir, 'state.json');
const load = (dir) => { try { return JSON.parse(fs.readFileSync(file(dir), 'utf8')); } catch (e) { if (e.code !== 'ENOENT') throw e; return { self: 'office-bot', prs: [] }; } };
const save = (dir, state) => { fs.writeFileSync(file(dir) + '.tmp', JSON.stringify(state)); fs.renameSync(file(dir) + '.tmp', file(dir)); };
const urlOf = (pr) => 'https://github.com/' + pr.repo + '/pull/' + pr.number;
const full = (pr) => ({ state: 'OPEN', title: '', body: '', headRefName: 'task/x', baseRefName: 'main', isDraft: false, mergedAt: null, labels: [], comments: [], statusCheckRollup: [], ...pr });

function seed(dir, prs, self = 'office-bot') { save(dir, { self, prs: prs.map(full) }); }
function prOf(dir, link) { return load(dir).prs.find((p) => urlOf(p) === link || String(p.number) === String(link)) || null; }

export { load, save, seed, prOf, urlOf };
