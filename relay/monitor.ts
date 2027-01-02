// The monitor (docs/design/monitor.md, ticket 2484): a new open GitHub issue on a watched repo, written by one of the
// repo's own people and not filed by the room, becomes one ticket in Triage. It is read once an hour while the switch
// Watch repos for new issues is on (off by default), and once when it is turned on. relay/monitor-plan.ts says what is
// filed and words it, relay/monitor-run.ts is the look, relay/monitor-store.ts keeps the state (the first look of each
// repo, the counts, the ticket of each issue). This file joins the look to gh and the tickets (live, tested against
// them in relay/test/monitor-live.test.ts, which also runs the whole loop against a made-up gh).
// The read is one gh api call for each repo (the REST list, which carries author_association and labels), and one for
// each pull request an issue names. It runs no session and puts no issue text in a command or a prompt: the text is
// only quoted in the ticket body. The ticket has no priority and no kind, and relay/pm-approve.ts neverText keeps a ticket
// with a Monitor line for the person, so Approve Triage tickets by itself and The PM may approve never move it.
// When the kept share falls under the floor (monitorFloor, once monitorLeast tickets are 14 days old) the look turns the
// switch off (turnOff) and needsOf() gives Needs you one item, kind monitor, for as long as the switch stays off.
// While the switch is on and issues wait past the daily limit (waiting in the store), needsOf() also gives one low item, kind monitor-waiting, with the count; its id holds the UTC day, so it comes once a day.
import * as tickets from './tickets.ts';
import * as config from './config.ts';
import * as gh from './gh.ts';
import * as run from './monitor-run.ts';
import * as plan from './monitor-plan.ts';
import { stoppedOf, waitingOf, FILE } from './monitor-store.ts';

const REPO = /^[\w.-]+\/[\w.-]+$/;

const settings = () => ({
  on: config.get('monitor') === true,
  repos: String(config.get('monitorRepos')).split(/[\s,]+/).filter((r) => REPO.test(r)),
  least: config.get('monitorLeast'),
  floor: config.get('monitorFloor')
});

const live = {
  settings,
  listAll: (channel) => tickets.listAll(channel),
  issues: async (repo) => {
    const out = JSON.parse(await gh.run(['api', 'repos/' + repo + '/issues?state=open&sort=created&direction=desc&per_page=30']));
    if (!Array.isArray(out)) throw new Error('gh sent no list of issues');
    return out;
  },
  merged: async (repo, nums) => {
    const out = {};
    for (const n of nums) {
      const r = await gh.exec(['api', 'repos/' + repo + '/pulls/' + n, '--jq', '.merged_at']);
      if (r.err && /\b404\b|Not Found/i.test(r.stderr)) continue;
      if (r.err) throw new Error(gh.said(r));
      const at = r.stdout.trim();
      if (at && at !== 'null') out[n] = at;
    }
    return out;
  },
  file: async (channel, made) => {
    const [status, out] = await tickets.fileAsRelay(channel, Object.assign({ priority: undefined, kind: undefined, triage: true, repo: null, base: null }, made));
    if (status >= 400 || !out || !out.ticket) throw new Error('could not file: ' + ((out && out.message) || status));
    return out.ticket.id;
  },
  turnOff: () => { config.set({ values: { monitor: false } }); }
};

const tick = (channel, now, deps?) => run.tick(channel, now, deps || live);

function needsOf(channel, now = Date.now()) {
  const s = stoppedOf(channel);
  if (s && !config.get('monitor')) return [{ id: 'monitor ' + s.at, line: s.line }];
  const n = config.get('monitor') ? waitingOf(channel, settings().repos) : 0;
  return n > 0 ? [{ kind: 'monitor-waiting', id: 'monitor-waiting ' + new Date(now).toISOString().slice(0, 10), line: n + (n === 1 ? ' issue waits' : ' issues wait') + ' for the monitor\'s limit of ' + plan.PER_DAY + ' tickets a day. They are filed on the next looks, none is dropped.' }] : [];
}

function start(channel) {
  let going = false;
  const look = () => {
    if (going) return Promise.resolve(0);
    going = true;
    return tick(channel, Date.now()).catch((e) => { console.error('The monitor look failed: ' + e.message); return 0; }).finally(() => { going = false; });
  };
  setInterval(look, 60 * 60 * 1000).unref();
  config.onChange((names) => { if (names.includes('monitor') && config.get('monitor')) look(); });
  setImmediate(look);
}

export { tick, start, needsOf, live, settings, FILE };
