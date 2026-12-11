// What a manager note names (relay/manager-note-refs.ts), and when every ticket and PR it names is closed.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import test from 'node:test';
import assert from 'node:assert';
import { refsOf, settled } from '../manager-note-refs.ts';

const TEXT = 'Ticket 684\'s Dev has been idle 2 days. Ticket 816 and ticket 795 are closed. PR 815 needs npm run pm-brief-eval.';

test('a note records the tickets and PRs its words name and the ids it was sent', () => {
  assert.deepStrictEqual(refsOf(TEXT, []), { tickets: ['684', '816', '795'], prs: ['815'] });
  assert.deepStrictEqual(refsOf('Look at https://github.com/o/r/pull/9, PRs 4 and 5.', ['T-1', '#7', 'PR 8']), { tickets: ['T-1'], prs: ['https://github.com/o/r/pull/9', '4', '5', '7', '8'] });
  assert.deepStrictEqual(refsOf('Nothing named here.', ['not valid!']), { tickets: [], prs: [] });
});

test('a note naming ticket 684 and PR 815 leaves when 684 closes and 815 merges, and not before', () => {
  const refs = refsOf('Ticket 684 is idle and PR 815 waits.', []);
  const when = (t, p) => settled(refs, { ticketClosed: (id) => t.includes(id), prClosed: (ref) => p.includes(ref) });
  assert.strictEqual(when([], []), false);
  assert.strictEqual(when(['684'], []), false);
  assert.strictEqual(when([], ['815']), false);
  assert.strictEqual(when(['684'], ['815']), true);
});

test('a note that names nothing never settles by itself', () => {
  assert.strictEqual(settled({ tickets: [], prs: [] }, { ticketClosed: () => true, prClosed: () => true }), false);
});

test('the manager\'s brief and the CLI hint tell it a note needs --ids or --key', () => {
  const brief = require('../manager-brief.ts').managerBrief({ cli: 'relay/ticket.ts', skills: '' });
  assert.match(brief, /manager note --ids \S+ --body/);
  assert.match(brief, /--key/);
  assert.match(require('fs').readFileSync(require('path').join(import.meta.dirname, '..', 'ticket.ts'), 'utf8'), /Use: ticket\.ts manager note --ids \S+ \(or --key STALL\)/);
});

test('an id with no digit, or a PR url with more after it, is not recorded as something that can close', () => {
  assert.deepStrictEqual(refsOf('x', ['stall', 'https://github.com/o/r/pull/9 x']), { tickets: [], prs: [] });
  assert.deepStrictEqual(refsOf('x', ['https://github.com/o/r/pull/9']), { tickets: [], prs: ['https://github.com/o/r/pull/9'] });
});
