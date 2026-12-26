// The room's setup: the files in the relay's own repo that say what the room installs and trusts. They are its
// dependencies (package.json, bun.lock, bunfig.toml), its container (docker/, Dockerfile, compose.yaml, setup.sh),
// Claude Code's settings for the repo (.claude/settings*.json) and its plugins (plugins.json), the room's own gates
// (relay/egress-hosts.json, the sites the container may reach; relay/cf-access.ts, who comes in through the tunnel;
// .githooks/, the secret check and the other checks before a commit or push), and this lock's own list (this file
// and .github/CODEOWNERS). A change to one is the likeliest way to slip outside code into the
// room, so only a person brings it in. Autopilot hands a PR in the relay's own repo that changes one to the person
// to merge (relay/autopilot-plan.ts), and an Update that the relay starts by itself, after a merge or when main
// moves (relay/relay-behind.ts), does not pull one: it waits in Needs you until the person presses Update
// (relay/update.ts). The person's own Update pulls it, and so does the relay's, for a change that reached main in a
// PR a person merged or approved (relay/setup-approval.ts).
//
// The rest of the relay's code merges and is pulled by itself, as Autopilot's top rung says. That code runs with
// every secret the room holds too, so this lock does not stop a change written to get around it: it makes sure a
// new dependency or a new container is seen by a person. CLAUDE.md, the constitution and the lint rules have their
// own lock (PROTECTED in relay/autopilot-plan.ts), and .github/workflows has its own gate on GitHub
// (relay/workflow-push.ts).
//
// .github/CODEOWNERS names the person as owner of the same paths, and the ruleset on main asks for their review,
// so the rule holds on GitHub too (relay/test/codeowners.test.ts keeps the two lists in step).
//
// SETUP_GATE=off in the relay's environment (.env in a container) turns both gates off. A session cannot change
// it: it is not a setting the API reaches.
//
//   touches(files) -> the files in the list that are the room's setup
//   gated() -> whether the gates are on
//   ownRepo(repo, relayDir?) -> whether a task's repo is the relay's own folder (RELAY_UPDATE_DIR, or the folder
//                               this file is in, as relay/update.ts has it), or a clone of the same GitHub repo
//   ownPr(url) -> whether a PR's link is on the relay's own GitHub repo
//   listed(files) -> a short list for a message: the first three, and how many more
import fs from 'fs';
import path from 'path';
import * as githubRepoModule from './github-repo.ts';

const PATHS = [/^package\.json$/, /^bun\.lock$/, /^bunfig\.toml$/, /^docker\//, /^Dockerfile$/, /^compose\.yaml$/, /^setup\.sh$/,
  /^\.claude\/settings[^/]*\.json$/, /^plugins\.json$/, /^relay\/egress-hosts\.json$/, /^relay\/cf-access\.ts$/, /^\.githooks\//,
  /^relay\/setup-files\.ts$/, /^\.github\/CODEOWNERS$/];

const touches = (files) => [...new Set((files || []).filter((f) => PATHS.some((p) => p.test(String(f)))))];
const gated = (env?) => String((env || process.env).SETUP_GATE || '').toLowerCase() !== 'off';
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
