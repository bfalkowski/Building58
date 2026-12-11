// T-45, T-386: the PM sets the order from PM trust rung 3 (Order). From there, the PM's token sets the priority and
// place of Triage and Ready tickets, and nothing else. Every other session's token gets 403 either way.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
const H = require('./helpers.ts');

const PR = 'https://github.com/o/r/pull/7';
const switchTo = (R, on) => R.call('POST', '/settings', { values: { pmTrust: on ? 3 : 1 } });
const switchNow = async (R) => (await R.call('GET', '/settings')).body.settings.find((s) => s.name === 'pmTrust').value >= 3;

test('the PM sets priority and order only with the switch on, only in Triage or Ready, and never a status', async (t) => {
  const R = await H.relay({});
  t.after(R.stop);
  const repo = H.makeRepo(R.home);
  const start = async (extra?) => (await R.call('POST', '/terminals', { cwd: repo, ...extra })).body;
  const tokenOf = (s) => H.until(() => { try { return { 'X-Office-Token': H.sessionToken(s.sessionId) }; } catch (e) { return null; } }, 'the token');
  const file = async (title, priority) => (await R.call('POST', '/tickets', { title, repo, priority })).body.ticket.id;
  const ids: Record<string, any> = {};
  for (const title of ['A', 'B', 'C', 'Started', 'Done', 'Rejected']) { ids[title] = await file(title, 'normal'); await H.sleep(5); }
  assert.strictEqual((await R.call('POST', '/tickets/' + ids.Done + '/move', { to: 'done', pr: PR })).status, 200);
  assert.strictEqual((await R.call('POST', '/tickets/' + ids.Rejected + '/move', { to: 'rejected' })).status, 200);
  assert.strictEqual((await R.call('POST', '/tickets/' + ids.Started + '/start', {})).status, 200);
  // A worker files one, which waits in Triage.
  const worker = await start(), reviewer = await start({ role: 'reviewer', pr: PR, title: 'Review' });
  const workerT = await tokenOf(worker), reviewerT = await tokenOf(reviewer);
  ids.T = (await R.call('POST', '/tickets', { title: 'In triage', priority: 'normal', kind: 'feature' }, workerT)).body.ticket.id;
  const pm = await start({ role: 'pm', title: 'PM: an idea' });
  const pmT = await tokenOf(pm);
  const ticket = async (id) => (await R.call('GET', '/tickets/' + id)).body.ticket;
  const prio = (id, priority, who?) => R.call('POST', '/tickets/' + id + '/edit', { priority }, who);
  const order = (id, where, who?) => R.call('POST', '/tickets/' + id + '/order', where, who);
  const titles = async () => (await R.call('GET', '/tickets')).body.tickets.map((x) => x.title);

  await t.test('off by default: the PM gets 403 and nothing changes', async () => {
    assert.strictEqual(await switchNow(R), false);
    const before = await titles();
    const r = await prio(ids.C, 'high', pmT);
    assert.strictEqual(r.status, 403);
    assert.match(r.body.message, /PM trust to Order/);
    assert.strictEqual((await order(ids.C, { before: ids.A }, pmT)).status, 403);
    assert.deepStrictEqual(await titles(), before);
  });

  await t.test('a worker and a reviewer get 403 with the switch off', async () => {
    for (const who of [workerT, reviewerT]) {
      assert.strictEqual((await prio(ids.C, 'high', who)).status, 403);
      assert.strictEqual((await order(ids.C, { before: ids.A }, who)).status, 403);
    }
  });

  await t.test('on: the PM sets priority and order on Triage and Ready tickets, and the ticket says so', async () => {
    assert.strictEqual((await switchTo(R, true)).status, 200);
    let r = await prio(ids.C, 'high', pmT);
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.body.ticket.priority, 'high');
    assert.strictEqual(r.body.ticket.orderedBy, 'PM');
    assert.strictEqual(r.body.ticket.orderedWhat, 'priority');
    r = await order(ids.B, { before: ids.A }, pmT);
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.body.ticket.orderedBy, 'PM');
    assert.strictEqual(r.body.ticket.orderedWhat, 'place');
    assert.deepStrictEqual((await titles()).slice(0, 3), ['C', 'B', 'A']);
    r = await prio(ids.T, 'low', pmT);
    assert.strictEqual(r.status, 200, 'a Triage ticket');
    assert.strictEqual(r.body.ticket.status, 'triage');
  });

  await t.test('on: the PM gets 403 on a started, done or rejected ticket', async () => {
    for (const id of [ids.Started, ids.Done, ids.Rejected]) {
      const before = await ticket(id);
      assert.strictEqual((await prio(id, 'high', pmT)).status, 403, id);
      assert.strictEqual((await order(id, { before: ids.A }, pmT)).status, 403, id);
      const after = await ticket(id);
      assert.deepStrictEqual([after.priority, after.rank, after.orderedBy], [before.priority, before.rank, before.orderedBy]);
    }
  });

  await t.test('on or off: the PM gets 403 on any status change, start or base', async () => {
    for (const on of [true, false]) {
      await switchTo(R, on);
      assert.strictEqual((await R.call('POST', '/tickets/' + ids.T + '/move', { to: 'ready' }, pmT)).status, 403);
      assert.strictEqual((await R.call('POST', '/tickets/' + ids.A + '/move', { to: 'rejected' }, pmT)).status, 403);
      assert.strictEqual((await R.call('POST', '/tickets/' + ids.A + '/start', {}, pmT)).status, 403);
      assert.strictEqual((await R.call('POST', '/tickets/' + ids.A + '/edit', { base: 'main' }, pmT)).status, 403);
      assert.strictEqual((await ticket(ids.T)).status, 'triage');
      assert.strictEqual((await ticket(ids.A)).status, 'ready');
    }
    await switchTo(R, true);
  });

  await t.test('a worker and a reviewer get 403 with the switch on', async () => {
    const before = await titles();
    for (const who of [workerT, reviewerT]) {
      assert.strictEqual((await prio(ids.A, 'low', who)).status, 403);
      assert.strictEqual((await order(ids.A, { before: ids.B }, who)).status, 403);
    }
    assert.deepStrictEqual(await titles(), before);
  });

  await t.test('the person changes any priority or order, and it is recorded as theirs', async () => {
    let r = await prio(ids.C, 'normal');
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.body.ticket.orderedBy, 'you');
    assert.strictEqual(r.body.ticket.orderedWhat, 'priority');
    r = await order(ids.B, { after: ids.A });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.body.ticket.orderedBy, 'you');
    assert.strictEqual(r.body.ticket.orderedWhat, 'place');
    assert.strictEqual((await prio(ids.Started, 'high')).status, 409, 'the person still gets 409 on a started ticket');
  });

  await t.test('ticket.ts priority and order work for the PM', async () => {
    const env = { ...process.env, OFFICE_TICKET_URL: R.base + '/tickets', OFFICE_TICKET_TOKEN: pmT['X-Office-Token'] };
    const cli = (...args) => execFileSync(process.execPath, [path.join(H.ROOT, 'relay', 'ticket.ts'), ...args], { env, encoding: 'utf8' });
    assert.match(cli('priority', ids.A, 'high'), new RegExp('^Priority: ' + ids.A + ' {2}high {2}A'));
    assert.match(cli('priority', ids.A, 'high'), new RegExp('^Already high, nothing changed: ' + ids.A), 'a priority it already has');
    assert.match(cli('order', ids.C, '--before', ids.B), new RegExp('^Placed: ' + ids.C + ' {2}before ' + ids.B));
    assert.strictEqual((await ticket(ids.C)).orderedBy, 'PM');
    // The PM leaves a ticket the person set as it is (T-46), so the list says which ones those are.
    const line = (id) => cli('list').split('\n').find((l) => l.startsWith(id + '  '));
    assert.match(line(ids.B), /\(set by the person\)$/, 'the person placed B');
    assert.doesNotMatch(line(ids.C), /set by the person/, 'the PM placed C');
    assert.throws(() => execFileSync(process.execPath, [path.join(H.ROOT, 'relay', 'ticket.ts'), 'priority', ids.Done, 'low'], { env, encoding: 'utf8', stdio: 'pipe' }), /Triage or Ready/);
  });

  await t.test('only the newest running PM may set the order', async () => {
    const newer = await start({ role: 'pm', title: 'PM: another idea' });
    const newerT = await tokenOf(newer);
    assert.strictEqual((await prio(ids.B, 'low', pmT)).status, 403);
    assert.strictEqual((await prio(ids.B, 'low', newerT)).status, 200);
  });

  await t.test('a PM that has been stopped does not take the order rights from the running PM', async () => {
    const ended = await start({ role: 'pm', title: 'PM: a later idea' });
    const endedT = await tokenOf(ended);
    assert.strictEqual((await prio(ids.B, 'low', endedT)).status, 200, 'it is the newest while it runs');
    assert.strictEqual((await prio(ids.B, 'normal', pmT)).status, 403);
    const others = (await R.call('GET', '/terminals')).body.terminals.filter((x) => x.role === 'pm' && x.running && x.id !== pm.id);
    assert.ok(others.length >= 2, 'the later PMs are running');
    for (const gone of others) assert.strictEqual((await R.call('POST', '/terminals/' + gone.id + '/stop', {})).status, 200);
    assert.strictEqual((await prio(ids.B, 'normal', pmT)).status, 200, 'the running PM may order');
  });
});

test('the standing PM sets the order even when a newer PM is running', async (t) => {
  const R = await H.relay({ RELAY_PM_SEAT: '1' });
  t.after(R.stop);
  const repo = H.makeRepo(R.home);
  const channel = JSON.parse(fs.readFileSync(path.join(H.ROOT, 'office', 'world.json'), 'utf8')).channel;
  const call = async (method, p, body?, token?) => {
    const r = await fetch('http://127.0.0.1:' + R.port + '/channels/' + channel + p, { method, headers: { 'Content-Type': 'application/json', ...(token ? { 'X-Office-Token': token } : { Authorization: 'Bearer test-key' }) }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json() };
  };
  const id = (await call('POST', '/tickets', { title: 'A', repo, priority: 'normal' })).body.ticket.id;
  assert.strictEqual((await call('POST', '/settings', { values: { pmTrust: 3 } })).status, 200);
  const standing = await H.until(async () => (await call('GET', '/terminals')).body.terminals.find((x) => x.role === 'pm' && x.standing && x.running), 'the standing PM');
  const newer = (await call('POST', '/terminals', { cwd: repo, role: 'pm', title: 'PM: later' })).body;
  const prio = async (priority, who) => call('POST', '/tickets/' + id + '/edit', { priority }, await H.until(() => { try { return H.sessionToken(who.sessionId); } catch (e) { return null; } }, 'the token'));
  const nr = await prio('high', newer); assert.strictEqual(nr.status, 403, JSON.stringify(nr.body));
  assert.strictEqual((await prio('high', standing)).status, 200, 'the standing PM may order');
});

test('the switch stays off after a restart unless the person turned it on', async (t) => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-test-')));
  let R = null;
  t.after(async () => { if (R) await R.kill(); fs.rmSync(home, { recursive: true, force: true }); });
  const restart = async () => { if (R) await R.kill(); R = await H.relay({}, home); };
  await restart();
  assert.strictEqual(await switchNow(R), false, 'off on a new relay');
  await restart();
  assert.strictEqual(await switchNow(R), false, 'still off after a restart');
  assert.strictEqual((await switchTo(R, true)).status, 200);
  await restart();
  assert.strictEqual(await switchNow(R), true, 'on after a restart, since the person turned it on');
  assert.strictEqual((await switchTo(R, false)).status, 200);
  await restart();
  assert.strictEqual(await switchNow(R), false, 'off again after the person turned it off');
});

// T-46: the PM's brief gives each ticket a priority and names the goal the order follows. With the switch
// on it places and reorders Triage and Ready tickets. With it off it only recommends an order.
test('the PM\'s brief asks for a priority on each ticket, and orders the work only with the switch on', async (t) => {
  const R = await H.relay({});
  t.after(R.stop);
  const repo = H.makeRepo(R.home);
  const briefOf = async (idea) => {
    const r = await R.call('POST', '/tickets/ask', { idea, repo });
    assert.strictEqual(r.status, 201, JSON.stringify(r.body));
    const screen = await H.until(async () => { const s = await R.screen(r.body.terminal); return /GOT\[You are the product manager[^\]\r\n]*\]/.test(s) && s; }, 'the whole brief');
    assert.ok(screen.includes('PASTED GOT[You are the product manager'), 'it went in as one paste');
    return screen.match(/GOT\[(You are the product manager[^\]\r\n]*)\]/)[1];
  };
  const off = await briefOf('An idea while off');
  assert.strictEqual((await switchTo(R, true)).status, 200);
  // Longer than Claude Code reads at once (T-34), so the end has to arrive too.
  const long = 'A long idea ' + 'with many words '.repeat(100) + 'that ends here';
  const on = await briefOf(long);

  for (const [name, brief] of [['off', off], ['on', on]]) {
    assert.ok(brief.includes('--priority high, normal or low on each'), name + ': a priority on each ticket');
    assert.ok(brief.includes('stronger checks first, then fewer decisions for the person, then a truer room, then looks'), name + ': the goal');
    assert.match(brief, /Do not change any code, commit, or open a pull request/, name);
    assert.match(brief, /stop once they are filed/, name);
    assert.match(brief, /end with one short list/, name);
    // T-239: wording changes to CLAUDE.md and the constitution gather in one ticket, apart from code tickets.
    assert.match(brief, /File code tickets without changes to CLAUDE\.md or docs\/constitution\.md/, name);
    assert.ok(brief.includes('into one open ticket, the one in Triage or Ready'), name + ': one grouped ticket');
    assert.match(brief, /ticket\.ts edit ID --body -/, name + ': it adds to the open one');
    assert.ok(brief.includes('the one in Triage or Ready whose title starts with "CLAUDE.md and constitution updates"'), name + ': a dated one counts too');
    assert.match(brief, /If create says Already filed because that title has started or was rejected, file it as "CLAUDE\.md and constitution updates, " and today's date/, name + ': a rejected title does not stop the next one');
    assert.ok(brief.includes('If the dated title also started or was rejected the same day, add a number after the date'), name + ': a same-day collision gets a number');
    assert.match(brief, /Each change you add takes back the person's approval/, name);
  }
  assert.ok(on.endsWith('The idea: ' + long), 'the whole brief arrived, idea last');
  assert.ok(off.endsWith('The idea: An idea while off'));

  assert.ok(on.includes('ticket.ts order ID --before ID'), 'on: it places new tickets');
  assert.ok(on.includes('reorder Triage and Ready tickets'), 'on: it reorders Triage and Ready');
  assert.ok(on.includes('Leave a ticket marked set by the person as it is'), 'on: it does not undo the person');
  assert.ok(on.includes('what you changed and why'), 'on: it says what it changed');
  assert.ok(off.includes('Do not run ticket.ts priority or order'), 'off: it does not try the commands');
  assert.ok(off.includes('the order you recommend'), 'off: it recommends an order');
  assert.doesNotMatch(off, /order ID --before/);
  assert.notStrictEqual(on.slice(0, on.indexOf('The idea:')), off.slice(0, off.indexOf('The idea:')));
});
