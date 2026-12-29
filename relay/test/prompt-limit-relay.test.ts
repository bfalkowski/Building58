// Through a real relay: a permission prompt that waits past the limit is refused and the session is told; one whose tool
// finished (PostToolUse) or that a person answered by typing is left alone (relay/prompt-limit.ts, relay/terminal.ts noteHook).
// The limit is 1.5 s here (RELAY_PROMPT_LIMIT_MS), looked at every 200 ms.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { relay, until } from './helpers.ts';

const REFUSAL = 'No person is here. Do this another way, or stop and say what you could not do.';

test('a permission prompt is refused after the limit; a finished tool and a typed answer are not', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-prompt-limit-'));
  const file = path.join(dir, 'deliveries.json');
  const R = await relay({ RELAY_DELIVERIES_FILE: file, RELAY_PROMPT_LIMIT_MS: '1500', RELAY_PROMPT_LIMIT_EVERY_MS: '200', RELAY_TOLD_HOLD_MS: '1' });
  t.after(async () => { await R.kill().catch(() => {}); await R.remove(); fs.rmSync(dir, { recursive: true, force: true }); });
  const open = async () => {
    const s = (await R.call('POST', '/terminals', { cwd: R.home })).body;
    await until(async () => (await R.screen(s.id)).includes('❯'), 'the prompt');
    const hook = (event) => R.hook({ session_id: s.sessionId.slice(0, 12), ...event });
    await hook({ hook_event_name: 'UserPromptSubmit' });
    return { s, hook };
  };
  const pending = () => { try { return Object.values(JSON.parse(fs.readFileSync(file, 'utf8'))).flat().map((d: any) => d.key); } catch (e) { return []; } };
  const prompt = { hook_event_name: 'Notification', notification_type: 'permission_prompt', message: 'Claude needs your permission to use Bash' };

  const done = await open(), typed = await open(), refused = await open();
  await done.hook(prompt); await done.hook({ hook_event_name: 'PostToolUse' });
  await typed.hook(prompt);
  const ws = new WebSocket('ws://127.0.0.1:' + R.port + '/channels/t/terminals/' + typed.s.id + '/keys?key=test-key-for-the-relay-tests');
  await new Promise((resolve, reject) => { ws.addEventListener('open', resolve, { once: true }); ws.addEventListener('error', () => reject(new Error('refused')), { once: true }); });
  ws.send('yes\r');
  await until(async () => (await R.screen(typed.s.id)).includes('GOT[yes]'), 'the typed answer on its screen');
  await refused.hook(prompt);

  await until(async () => pending().includes('permission-refused ' + refused.s.id), 'the refusal saved for the session that waited');
  assert.ok(!pending().includes('permission-refused ' + done.s.id), 'a finished tool is not refused');
  assert.ok(!pending().includes('permission-refused ' + typed.s.id), 'an answered prompt is not refused');
  await refused.hook({ hook_event_name: 'Stop' });
  await until(async () => (await R.screen(refused.s.id)).replace(/\s+/g, '').includes(REFUSAL.replace(/\s+/g, '')), 'the refusal text on the session\'s screen');
  ws.close();
});

test('a question waits for the limit and gets its first option; one that names a one-way door stays', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-ask-limit-'));
  const file = path.join(dir, 'deliveries.json');
  const R = await relay({ RELAY_DELIVERIES_FILE: file, RELAY_PROMPT_LIMIT_MS: '1500', RELAY_PROMPT_LIMIT_EVERY_MS: '200', RELAY_TOLD_HOLD_MS: '1' });
  t.after(async () => { await R.kill().catch(() => {}); await R.remove(); fs.rmSync(dir, { recursive: true, force: true }); });
  const open = async () => {
    const s = (await R.call('POST', '/terminals', { cwd: R.home })).body;
    await until(async () => (await R.screen(s.id)).includes('❯'), 'the prompt');
    const hook = (event) => R.hook({ session_id: s.sessionId.slice(0, 12), ...event });
    await hook({ hook_event_name: 'UserPromptSubmit' });
    return { s, hook };
  };
  const pending = () => { try { return Object.values(JSON.parse(fs.readFileSync(file, 'utf8'))).flat().map((d: any) => d.key); } catch (e) { return []; } };
  const ask = (question) => ({ hook_event_name: 'PreToolUse', tool_name: 'AskUserQuestion', tool_input: { questions: [{ question, options: [{ label: 'First one' }, { label: 'Second' }] }] } });
  const dialog = { hook_event_name: 'Notification', notification_type: 'elicitation_dialog', message: 'Claude needs your input' };
  const plain = await open(), door = await open();
  await plain.hook(ask('Which name for the helper?')); await plain.hook(dialog);
  await door.hook(ask('Merge the PR now?')); await door.hook(dialog);
  await until(async () => pending().includes('question-answered ' + plain.s.id), 'the first option taken for the plain question');
  assert.ok(!pending().includes('question-answered ' + door.s.id), 'a one-way door is not answered');
  const mine = await until(async () => { const m = ((await R.call('GET', '/needs-you')).body.items || []).filter((i) => i.terminal === door.s.id); return m.length ? m : null; }, 'the one-way door on Needs you');
  assert.deepStrictEqual(mine.map((i) => [i.kind, i.severity]), [['one-way-door', 'high']]);
});
