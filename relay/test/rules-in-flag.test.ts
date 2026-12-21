// A Dev's rules go to Claude Code in --append-system-prompt, and only the ticket is typed (ticket 1367). The system prompt
// is not part of the conversation, so a compaction does not drop the rules. The flag is on each start and each resume,
// and the rules hold no key, since the flag shows in the process list. The fake claude prints its arguments, so the
// screen shows what the flag carried.
import fs from 'fs';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { relay, makeRepo, until } from './helpers.ts';

test('a Dev starts with its rules in the flag and has only the ticket typed', async (t) => {
  const R = await relay(), { call, screen } = R, repo = makeRepo(R.home);
  t.after(R.stop);
  const flagOf = (s) => { const i = s.indexOf('--append-system-prompt '); return i < 0 ? null : s.slice(i + 23).replace(/\s+/g, ' '); };
  let task;

  await t.test('the start command carries the rules, and the typed text holds only the ticket', async () => {
    task = (await call('POST', '/tasks', { title: 'Add a radio', brief: 'Keep it small.', repo, ticket: '77' })).body.task;
    const out = await until(async () => { const s = await screen(task.worker.terminal); return /GOT\[[^\]\r\n]*\]/.test(s) && s; }, 'the typed text');
    const flag = flagOf(out.replace(/\r?\n(?=[^\n]*GOT)/, ' '));
    assert.ok(flag, 'the start has --append-system-prompt');
    for (const rule of ['so stay in it.', 'Do not merge it.', 'gh pr checks --watch', 'ticket.ts create "Title"', 'Start the PR title with 77 and a colon']) {
      assert.ok(flag.includes(rule), 'the flag lacks: ' + rule);
    }
    const typed = out.slice(out.indexOf('GOT['));
    assert.match(typed, /GOT\[[^\]]*Your task is to build this now: Add a radio\. Keep it small\./);
    for (const rule of ['so stay in it.', 'Do not merge it.', 'gh pr checks --watch', 'Start the PR title with']) {
      assert.ok(!typed.includes(rule), 'the typed text holds a rule: ' + rule);
    }
  });

  await t.test('a brought-back worker carries the rules again, since a resume does not keep the system prompt', async () => {
    await until(async () => (await call('GET', '/tasks/' + task.id)).body.task.owner, 'the owner');
    R.hook({ hook_event_name: 'UserPromptSubmit', session_id: task.owner.sessionId.slice(0, 12) });
    await until(async () => (await call('GET', '/tasks/' + task.id)).body.task.briefed === true, 'the brief to be in');
    await call('POST', '/terminals/' + task.worker.terminal + '/stop', {});
    await until(async () => !(await call('GET', '/terminals')).body.terminals.some((x) => x.id === task.worker.terminal), 'it to stop');
    const r = await call('POST', '/tasks/' + task.id + '/resume', {});
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    const out = await until(async () => { const s = await screen(r.body.task.worker.terminal); return s.includes('--resume') && s; }, 'the resume');
    assert.ok(flagOf(out) && flagOf(out).includes('Do not merge it.'), 'the resume has the flag');
    assert.ok(!out.includes('GOT['), 'nothing is typed again');
  });
});

test('the rules in the flag hold no key', () => {
  const src = fs.readFileSync(path.join(import.meta.dirname, '..', 'tasks.ts'), 'utf8');
  const rules = src.slice(src.indexOf('const rules = ('), src.indexOf('return { rules, typed }'));
  assert.doesNotMatch(rules, /process\.env|RELAY_KEY|OFFICE_TICKET_TOKEN|token/i);
});
