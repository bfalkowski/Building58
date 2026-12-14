// The relay's code: the files in the relay's own repo that run as the relay, set up the container or the
// sessions, or run in the person's browser with the relay key. A change to one can take every secret the
// relay holds, so only a person brings it in. Autopilot hands a PR in the relay's own repo that changes one
// to the person to merge (relay/autopilot-plan.ts), and an Update that the relay starts by itself, after a
// merge or when main moves (relay/relay-behind.ts), does not pull one: it waits in Needs you until the person
// presses Update (relay/update.ts). The person's own Update pulls it.
//
// The paths: relay/ (not relay/test/), office/, shared/, index.html, docker/, Dockerfile, compose.yaml,
// setup.sh, .githooks/, .claude/, plugins.json, package.json, bun.lock and bunfig.toml. .github/workflows
// has its own gate on GitHub (relay/workflow-push.ts), and CLAUDE.md and the constitution have theirs
// (PROTECTED in relay/autopilot-plan.ts).
//
// .github/CODEOWNERS names the person as owner of the same paths, and the ruleset on main asks for their review,
// so the rule holds on GitHub too (relay/test/codeowners.test.ts keeps the two lists in step).
//
// RELAY_CODE_GATE=off in the relay's environment (.env in a container) turns both gates off, so the office
// builds itself again. A session cannot change it: it is not a setting the API reaches.
//
//   touches(files) -> the files in the list that are the relay's code
//   gated() -> whether the gates are on
//   ownRepo(repo, relayDir?) -> whether a task's repo is the relay's own folder (RELAY_UPDATE_DIR, or the folder
//                               this file is in, as relay/update.ts has it), or a clone of the same GitHub repo
//   ownPr(url) -> whether a PR's link is on the relay's own GitHub repo
//   listed(files) -> a short list for a message: the first three, and how many more
import fs from 'fs';
import path from 'path';
import * as githubRepoModule from './github-repo.ts';

const PATHS = [/^relay\/(?!test\/)/, /^office\//, /^shared\//, /^index\.html$/, /^docker\//, /^Dockerfile$/, /^compose\.yaml$/, /^setup\.sh$/,
  /^\.githooks\//, /^\.claude\//, /^plugins\.json$/, /^package\.json$/, /^bun\.lock$/, /^bunfig\.toml$/];

const touches = (files) => [...new Set((files || []).filter((f) => PATHS.some((p) => p.test(String(f)))))];
const gated = (env?) => String((env || process.env).RELAY_CODE_GATE || '').toLowerCase() !== 'off';
const realOf = (f) => { try { return fs.realpathSync(f); } catch (e) { return path.resolve(String(f)); } };
const relayDir = () => path.resolve(process.env.RELAY_UPDATE_DIR || path.join(import.meta.dirname, '..'));
function ownRepo(repo, dir?) {
  const relayDir_ = dir || relayDir();
  if (!repo) return false;
  if (realOf(repo) === realOf(relayDir_)) return true;
  const mine = githubRepoModule.githubOf(relayDir_);
  return !!mine && githubRepoModule.githubOf(repo) === mine;
}
function ownPr(url) {
  const m = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/\d+/.exec(String(url || ''));
  const mine = m && githubRepoModule.githubOf(relayDir());
  return !!mine && (m[1] + '/' + m[2]).toLowerCase() === mine;
}
const listed = (files) => (files.length <= 3 ? files.join(', ') : files.slice(0, 3).join(', ') + ' and ' + (files.length - 3) + ' more');

export { touches, gated, ownRepo, ownPr, listed, PATHS };
