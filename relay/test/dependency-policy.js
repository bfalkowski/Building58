// The dependency policy's check (docs/constitution.md article 9), apart from the files it reads, so
// relay/test/dependency-policy.test.js can run it on examples.
'use strict';

const EXACT = /^\d+\.\d+\.\d+(-[\w.]+)?$/;

function listed(constitution) {
  const start = constitution.search(/^### 9\. /m);
  if (start < 0) return [];
  const rest = constitution.slice(start).split('\n').slice(1);
  const end = rest.findIndex((line) => /^#{1,3} /.test(line));
  const body = end < 0 ? rest : rest.slice(0, end);
  return body.map((line) => line.match(/^- `([^`]+)`:/)).filter(Boolean).map((m) => m[1]);
}

function problems(dependencies, names, lock) {
  const found = [];
  if (!lock) found.push('package-lock.json is missing. Run npm install and commit it.');
  for (const [name, version] of Object.entries(dependencies || {})) {
    if (!names.includes(name)) found.push(name + ' is a runtime dependency that docs/constitution.md article 9 does not list. Add it there with the reason it is worth it, or remove it.');
    if (!EXACT.test(version)) found.push(name + ' is at ' + version + ' in package.json. Name an exact version, like 1.2.3, not a range.');
    else if (lock && ((lock.packages || {})['node_modules/' + name] || {}).version !== version) found.push(name + '@' + version + ' is not what package-lock.json holds. Run npm install.');
  }
  for (const name of names) if (!(dependencies || {})[name]) found.push(name + ' is listed in article 9 but is not in dependencies. Remove it from the list, or add the package.');
  return found;
}

module.exports = { listed, problems };
