// Open subagents through a real relay (relay/subagents.ts, relay/terminal.ts): SubagentStart opens one,
// a background Agent call's PostToolUse and the parent's Stop do not close it, only SubagentStop does,
// and the open set is saved in sessions.json with the session so a restart finds it again.
import fs from 'fs';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { relay, makeRepo, until } from './helpers.ts';
import { launch } from '../session-host.ts';

test('an open subagent is busy on the Floor until SubagentStop, and is saved with the session', async (t) => {
  const R = await relay({ RELAY_SESSIONS_SAVE_MS: '0' });
  t.after(() => R.stop());
  const repo = makeRepo(R.home);
  const s = (await R.call('POST', '/terminals', { cwd: repo })).body;
  await until(async () => (await R.screen(s.id)).includes('❯'), 'its prompt');
  const say = (event, extra?) => R.hook(Object.assign({ hook_event_name: event, session_id: s.sessionId.slice(0, 12) }, extra));
  const rowOf = async () => (await R.call('GET', '/floor')).body.sessions.find((r) => r.terminal === s.id);
  const saved = () => ((JSON.parse(fs.readFileSync(path.join(R.home, '.office-world', 'sessions.json'), 'utf8')).t || []).find((x) => x.terminal === s.id) || {}).subagents;
  const transcript = path.join(R.home, 'proj', s.sessionId + '.jsonl');

  await say('UserPromptSubmit');
  await say('SubagentStart', { agent_id: 'bg1', agent_type: 'Explore', transcript_path: transcript });
  await say('PostToolUse', { tool_name: 'Agent' });
  await say('Stop');
  await until(async () => /^job: /.test((await rowOf()).state), 'the Floor to call it busy with a job');
  assert.match((await rowOf()).state, /a subagent it started still runs/);
  await until(() => saved() && saved().bg1, 'the open subagent in sessions.json');
  assert.strictEqual(saved().bg1.transcript, path.join(R.home, 'proj', s.sessionId, 'subagents', 'agent-bg1.jsonl'));

  await say('SubagentStop', { agent_id: 'bg1' });
  await until(async () => /^idle/.test((await rowOf()).state), 'the Floor to call it idle');
  await until(() => saved() === undefined, 'the subagent gone from sessions.json');
});

test('a stop is refused while a subagent is open, and a restart reads the open subagents back', async (t) => {
  const host = launch();
  t.after(() => new Promise<any>((r) => host.stop(r)));
  assert.strictEqual(await host.ready, true);
  const env = { RELAY_WORKER: '1', RELAY_HOST_SOCKET: host.socket, RELAY_RESUME: '1', RELAY_SESSIONS_SAVE_MS: '0' };
  let R = await relay(env);
  const home = R.home, port = R.port;
  t.after(async () => { await R.kill().catch(() => {}); await R.remove(); });
  const repo = makeRepo(home);
  const s = (await R.call('POST', '/terminals', { cwd: repo })).body;
  await until(async () => (await R.screen(s.id)).includes('❯'), 'its prompt');
  const say = (event, extra?) => R.hook(Object.assign({ hook_event_name: event, session_id: s.sessionId.slice(0, 12) }, extra));
  const rowOf = async () => (await R.call('GET', '/floor')).body.sessions.find((r) => r.terminal === s.id);
  const transcript = path.join(home, 'proj', s.sessionId + '.jsonl');
  await say('UserPromptSubmit');
  await say('SubagentStart', { agent_id: 'bg1', agent_type: 'Explore', transcript_path: transcript });
  await say('Stop');
  await until(async () => (await rowOf()).safe === false && /subagent it started still runs/.test((await rowOf()).why), 'the Floor to call a stop unsafe while the subagent runs');
  const refused = await R.call('POST', '/floor/stop', { who: s.id });
  assert.strictEqual(refused.status, 409, JSON.stringify(refused.body));
  assert.strictEqual(refused.body.error, 'not_safe');
  assert.match(refused.body.message, /a subagent it started still runs, and a stop would end it/);
  const saved = () => ((JSON.parse(fs.readFileSync(path.join(home, '.office-world', 'sessions.json'), 'utf8')).t || []).find((x) => x.terminal === s.id) || {}).subagents;
  await until(() => saved() && saved().bg1, 'the open subagent in sessions.json');

  await R.kill();
  R = await relay(env, home, { port });
  const back = await until(async () => { const f = (await R.call('GET', '/floor')).body.sessions; return f.find((r) => r.terminal === s.id); }, 'the session back');
  assert.match(back.state, /a subagent it started still runs/, 'the restart read t.subagents back');
  assert.strictEqual(back.safe, false);
});
