// Did the turn end? A transcript with an end entry after the last prompt says yes; one still in a turn says no.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { transcriptEnded, screenIdle, endedOf } from '../turn-ended.ts';

const prompt = (text = 'go') => ({ type: 'user', message: { role: 'user', content: text } });
const tool = { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', content: 'ok' }] } };
const said = { type: 'assistant', message: { content: [{ type: 'text', text: 'done' }] } };
const end = (subtype) => ({ type: 'system', subtype });
const file = (entries) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'turn-ended-'));
  const f = path.join(dir, 's.jsonl');
  fs.writeFileSync(f, entries.map((e) => JSON.stringify(e)).join('\n') + '\n');
  return f;
};

test('transcriptEnded: an end entry after the last prompt is true; a turn still going is false', () => {
  assert.strictEqual(transcriptEnded(file([prompt(), said, end('turn_duration')])), true);
  assert.strictEqual(transcriptEnded(file([prompt(), said, end('stop_hook_summary')])), true);
  assert.strictEqual(transcriptEnded(file([prompt(), said, end('turn_duration'), prompt('next'), said])), false, 'a new prompt began a turn');
  assert.strictEqual(transcriptEnded(file([prompt(), said, tool])), false, 'no end entry');
  assert.strictEqual(transcriptEnded(file([prompt(), end('turn_duration'), tool, said])), true, 'a tool result is not a prompt');
  assert.strictEqual(transcriptEnded(file([prompt(), said, end('other')])), false);
});

test('transcriptEnded: a missing file, none, or a torn line is false or skipped', () => {
  assert.strictEqual(transcriptEnded(null), false);
  assert.strictEqual(transcriptEnded('/nonexistent/x.jsonl'), false);
  const f = file([prompt(), end('turn_duration')]);
  fs.appendFileSync(f, '{"type":"user","mess');
  assert.strictEqual(transcriptEnded(f), true);
});

test('screenIdle: the prompt box is idle; the interrupt hint or a menu is not', () => {
  assert.strictEqual(screenIdle('╭──╮│>❯│╰──╯?forshortcuts'), true);
  assert.strictEqual(screenIdle('✻Thinking…(esctointerrupt)│❯│'), false);
  assert.strictEqual(screenIdle('❯1.Yes2.No'), false);
  assert.strictEqual(screenIdle('working'), false);
  assert.strictEqual(endedOf(null, '│❯│'), true);
  assert.strictEqual(endedOf(file([prompt(), said]), 'working'), false);
});

test('screenIdle: the rows relay/screen.ts reads from real bytes show the idle prompt, and the latin1 tail does not', async () => {
  const screens = await import('../screen.ts');
  const read = (text) => new Promise<string>((done) => {
    const s = screens.open(60, 6);
    screens.feed(s, Buffer.from(text));
    screens.rows(s, (rows) => { screens.close(s); done(rows.replace(/\s+/g, '')); });
  });
  assert.strictEqual(screenIdle(await read('╭────╮\r\n│ > ❯ │\r\n╰────╯\r\n  ? for shortcuts')), true);
  assert.strictEqual(screenIdle(await read('✻ Thinking… (esc to interrupt)\r\n│ ❯ │')), false);
  assert.strictEqual(screenIdle(Buffer.from('│ ❯ │').toString('latin1')), false, 'the tail is latin1: the mark is not in it');
});
