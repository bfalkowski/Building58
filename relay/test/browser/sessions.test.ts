// The Claude Code panel in a browser (relay/test/browser/page.ts), with WebGL off: Add worker starts a
// session in its own checkout, or in the folder itself with Use this folder. Clean up
// deletes files git ignores with no question. A reviewer that could not start says so, and the panel's refresh does not
// replace that before you can read it. Keys go over the WebSocket (T-648) unless it is refused, and then by
// POST /terminals/{id}/input, so the tests of that fallback make the relay refuse the stream, as refuseStream does.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { makeRepo } from '../helpers.ts';
import { office, pageTest, screenText, errorsBut } from './page.ts';

let o;
test.before(async () => { o = await office({ scene: false }); });
test.after(() => o && o.stop());
const get = () => o;

// The page's WebSocket asks for /keys-refused instead of /keys, which the relay refuses with a 404, as it refuses any stream it will not open.
const refuseStream = (page) => page.addInitScript(() => {
  const Real = window.WebSocket;
  window.WebSocket = class extends Real { constructor(u, p) { super(String(u).replace(/\/keys(\?|$)/, '/keys-refused$1'), p); } };
});

// Adds a worker from the panel, and waits until the panel shows that session and its fake claude has drawn its
// last line before the prompt. A session an earlier test stopped leaves the list when its process exits, after the stop answered, so the new session is found by its id, not by a count. A session the page attached before still says Running in, so the wait is for
// the new session's own id.
async function addWorker(p, folder, here) {
  const page = p.page;
  await page.fill('#cc-cwd', folder);
  await page.getByLabel('Use this folder').setChecked(!!here);
  const before = new Set((await o.R.call('GET', '/terminals')).body.terminals.map((x) => x.id));
  const answered = page.waitForResponse((r) => r.request().method() === 'POST' && /^\/channels\/t\/(terminals|checkouts)$/.test(new URL(r.url()).pathname));
  await page.click('#cc-start');
  const id = (await (await answered).json()).id;
  const terms = (await o.R.call('GET', '/terminals')).body.terminals;
  assert.deepStrictEqual(terms.map((x) => x.id).filter((x) => !before.has(x)), [id], 'one new session');
  const t = terms.find((x) => x.id === id);
  await page.locator('#cc-status[data-state="on"]', { hasText: 'session ' + t.sessionId.slice(0, 8) }).waitFor();
  await page.locator('#cc-term .xterm-rows', { hasText: 'child session:' }).waitFor();
  return t;
}
const stopAll = (...ts) => Promise.all(ts.map((t) => o.R.call('POST', '/terminals/' + t.id + '/stop', {})));
const runningIn = (p) => p.page.innerText('#cc-status').then((s) => s.replace(/^Running in (.*) · session \w+$/, '$1'));

pageTest('Add worker starts a session in its own checkout, and the terminal shows it', get, async (p) => {
  const repo = makeRepo(o.R.home, 'add-repo');
  await p.open();
  const t = await addWorker(p, repo, false);
  assert.notStrictEqual(t.cwd, repo, 'a checkout, not the folder');
  assert.strictEqual(t.from, repo);
  assert.strictEqual(await runningIn(p), t.cwd);
  assert.match(await screenText(p), /child session:/);
  // The session has a person on the Floor, and the panel is titled with their name.
  const name = (await p.page.innerText('#cc-title')).replace(/^Claude Code · /, '');
  assert.ok(name && name !== 'Claude Code', 'the panel names the person');
  await p.page.locator('#cards .desk', { hasText: name }).waitFor();
  // What you type goes to that session.
  await p.page.click('#cc-term');
  await p.page.keyboard.type('hello there');
  await p.page.keyboard.press('Enter');
  await p.page.locator('#cc-term .xterm-rows', { hasText: 'GOT[hello there]' }).waitFor();
  assert.deepStrictEqual(p.errors, []);
});

pageTest('the page keeps the relay key out of its address and its cookies, and opens the keys socket with a ticket, not the key (F6)', get, async (p) => {
  const repo = makeRepo(o.R.home, 'ticket-repo');
  const sockets = [];
  p.page.on('websocket', (ws) => sockets.push(ws.url()));
  await p.open();
  assert.doesNotMatch(p.page.url(), /key=/, 'the key left the address');
  assert.deepStrictEqual(await p.context.cookies(), [], 'no cookie at all');
  assert.strictEqual(await p.page.evaluate(() => localStorage.getItem('relay.key')), 'test-key-for-the-relay-tests');
  const t = await addWorker(p, repo, false);
  await p.page.click('#cc-term');
  await p.page.keyboard.type('on a ticket');
  await p.page.keyboard.press('Enter');
  await p.page.locator('#cc-term .xterm-rows', { hasText: 'GOT[on a ticket]' }).waitFor();
  const keys = sockets.filter((u) => u.includes('/terminals/' + t.id + '/keys'));
  assert.ok(keys.length >= 1, 'the keys went over the socket');
  for (const u of keys) { assert.match(u, /\/keys\?ticket=[\w-]{32}$/); assert.doesNotMatch(u, /key=test-key-for-the-relay-tests/); }
  await stopAll(t);
  assert.deepStrictEqual(p.errors, []);
});

pageTest('keys typed while a send is on its way go together in the next one, so a slow relay does not cost a request a letter (T-613)', get, async (p) => {
  await refuseStream(p.page);
  await p.open();
  const w = await addWorker(p, makeRepo(o.R.home, 'batch-repo'), false);
  try {
    let sends = 0;
    await p.page.route(/\/terminals\/[0-9a-f]{12}\/input$/, async (r) => { sends++; await new Promise<any>((d) => setTimeout(d, 300)); await r.continue(); });
    const text = 'typed fast through a slow relay';
    await p.page.click('#cc-term');
    await p.page.keyboard.type(text, { delay: 20 });
    await p.page.keyboard.press('Enter');
    await p.page.locator('#cc-term .xterm-rows', { hasText: 'GOT[' + text + ']' }).waitFor();
    assert.ok(sends < text.length / 2, 'the keys went in ' + sends + ' sends, for ' + text.length + ' letters');
  } finally {
    await p.page.unroute(/\/terminals\/[0-9a-f]{12}\/input$/);
    await stopAll(w);
  }
});

pageTest('Enter goes in a send of its own, as the relay types it, not joined to the text before it (T-613)', get, async (p) => {
  await refuseStream(p.page);
  await p.open();
  const w = await addWorker(p, makeRepo(o.R.home, 'enter-repo'), false);
  try {
    const bodies = [];
    await p.page.route(/\/terminals\/[0-9a-f]{12}\/input$/, async (r) => { bodies.push(JSON.parse(r.request().postData()).data); await new Promise<any>((d) => setTimeout(d, 300)); await r.continue(); });
    await p.page.click('#cc-term');
    await p.page.keyboard.type('enter alone', { delay: 10 });
    await p.page.keyboard.press('Enter');
    await p.page.locator('#cc-term .xterm-rows', { hasText: 'GOT[enter alone]' }).waitFor();
    assert.strictEqual(bodies[bodies.length - 1], '\r', 'the last send is Enter alone');
    assert.ok(!bodies.some((b) => b.length > 1 && /[\r\n]/.test(b)), 'no send joins text and Enter: ' + JSON.stringify(bodies));
  } finally {
    await p.page.unroute(/\/terminals\/[0-9a-f]{12}\/input$/);
    await stopAll(w);
  }
});

pageTest('keys still waiting when you switch sessions go to the session they were typed in (T-613)', get, async (p) => {
  await refuseStream(p.page);
  await p.open();
  const a = await addWorker(p, makeRepo(o.R.home, 'switch-a'), false);
  const b = await addWorker(p, makeRepo(o.R.home, 'switch-b'), false);
  try {
    const sent = [];
    await p.page.route(/\/terminals\/[0-9a-f]{12}\/input$/, async (r) => { sent.push({ id: r.request().url().match(/terminals\/([0-9a-f]{12})\/input/)[1], data: JSON.parse(r.request().postData()).data }); await new Promise<any>((d) => setTimeout(d, 300)); await r.continue(); });
    // The panel takes no keys until the session answers, so each switch waits for the panel to name the session.
    const show = async (t) => {
      await p.page.evaluate((id) => window.dispatchEvent(new CustomEvent('office:session', { detail: { terminal: id } })), t.id);
      await p.page.locator('#cc-status', { hasText: 'session ' + t.sessionId.slice(0, 8) }).waitFor();
    };
    await show(a);
    await p.page.click('#cc-term');
    await p.page.keyboard.type('only for a', { delay: 10 });
    await show(b);
    await p.page.click('#cc-term');
    await p.page.keyboard.type('only for b', { delay: 10 });
    await p.page.keyboard.press('Enter');
    await p.page.locator('#cc-term .xterm-rows', { hasText: 'GOT[only for b]' }).waitFor();
    const to = (id) => sent.filter((x) => x.id === id).map((x) => x.data).join('');
    assert.strictEqual(to(a.id), 'only for a', 'the keys typed for a reached a');
    assert.ok(!to(b.id).includes('for a'), 'none of a\'s keys reached b');
  } finally {
    await p.page.unroute(/\/terminals\/[0-9a-f]{12}\/input$/);
    await stopAll(a, b);
  }
});

pageTest('after a send fails, the keys typed next still reach the session (T-613)', get, async (p) => {
  await refuseStream(p.page);
  await p.open();
  const w = await addWorker(p, makeRepo(o.R.home, 'fail-repo'), false);
  try {
    let first = true;
    await p.page.route(/\/terminals\/[0-9a-f]{12}\/input$/, async (r) => { if (first) { first = false; await r.abort(); return; } await r.continue(); });
    await p.page.click('#cc-term');
    const failed = p.page.waitForEvent('requestfailed', (r) => /\/input$/.test(r.url()));
    await p.page.keyboard.type('x');
    await failed;
    await p.page.keyboard.type('kept', { delay: 10 });
    await p.page.keyboard.press('Enter');
    await p.page.locator('#cc-term .xterm-rows', { hasText: 'GOT[kept]' }).waitFor();
    p.errors = p.errors.filter((e) => !/input|Failed to load resource|ERR_FAILED|WebSocket connection/.test(e));
    assert.deepStrictEqual(p.errors, [], 'no page error but the aborted send');
  } finally {
    await p.page.unroute(/\/terminals\/[0-9a-f]{12}\/input$/);
    await stopAll(w);
  }
});

pageTest('Use this folder starts the session in the folder itself', get, async (p) => {
  const repo = makeRepo(o.R.home, 'here-repo');
  await p.open();
  const t = await addWorker(p, repo, true);
  assert.strictEqual(t.cwd, repo);
  assert.strictEqual(await runningIn(p), repo);
  const branches = execFileSync('git', ['branch', '--format=%(refname:short)'], { cwd: repo, encoding: 'utf8' }).trim();
  assert.strictEqual(branches, 'main', 'no branch was made for it');
  assert.deepStrictEqual(p.errors, []);
});

pageTest('Clean up deletes files git ignores with no question, and removes the checkout', get, async (p) => {
  const repo = makeRepo(o.R.home, 'clean-repo');
  fs.writeFileSync(path.join(repo, '.gitignore'), 'secret.env\n');
  execFileSync('git', ['add', '.gitignore'], { cwd: repo });
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'ignore'], { cwd: repo });
  await p.open();
  const t = await addWorker(p, repo, false);
  const checkout = (await o.R.call('GET', '/checkouts')).body.checkouts.find((c) => c.path === t.cwd);
  assert.ok(checkout, 'the relay lists its checkout');
  fs.writeFileSync(path.join(t.cwd, 'secret.env'), 'A=1\n');
  await p.page.click('#cc-stop');
  await p.page.locator('#cc-status', { hasText: /^Stopped\./ }).waitFor();

  const row = p.page.locator('.cc-ask', { hasText: 'Checkout with nobody in it: ' + t.cwd });
  await row.getByRole('button', { name: 'Clean up' }).click();
  await p.page.locator('#cc-status', { hasText: 'Removed ' + t.cwd + '.' }).waitFor();
  await row.waitFor({ state: 'detached' });
  assert.strictEqual(fs.existsSync(t.cwd), false, 'the checkout is gone');
  assert.deepStrictEqual(errorsBut(p, 409, '/channels/t/checkouts/' + checkout.id + '/clean'), [], 'only the 409 that asks about ignored files, sent again with the list');
});

// T-153: a PM checkout left with a file says it was the PM's.
pageTest('a checkout the PM left says it was the PM\'s', get, async (p) => {
  const repo = makeRepo(o.R.home, 'pm-repo');
  await p.open();
  const r = await o.R.call('POST', '/tickets/ask', { idea: 'A radio', repo });
  assert.strictEqual(r.status, 201, JSON.stringify(r.body));
  const pm = (await o.R.call('GET', '/terminals')).body.terminals.find((x) => x.id === r.body.terminal);
  fs.writeFileSync(path.join(pm.cwd, 'notes.txt'), 'kept\n');
  await o.R.call('POST', '/terminals/' + pm.id + '/stop', {});
  await p.page.locator('.cc-ask', { hasText: 'Checkout for the PM with nobody in it: ' + pm.cwd }).waitFor();
  assert.deepStrictEqual(p.errors, []);
});

pageTest('a reviewer that could not start says why, and the refresh leaves that on screen', get, async (p) => {
  const folder = fs.mkdtempSync(path.join(o.R.home, 'gone-'));
  await p.open();
  await addWorker(p, folder, true);
  fs.rmSync(folder, { recursive: true });  // Get a review starts the reviewer in this folder, which is now gone
  await p.page.click('#cc-review');
  const said = 'Could not start a reviewer: There is no folder ' + folder + '.';
  const status = p.page.locator('#cc-status', { hasText: said });
  await status.waitFor();
  // The panel reads the sessions every two seconds, and each read can rewrite this line. The third answer
  // has arrived, so the page has handled at least two, and the message is still there.
  for (let i = 0; i < 3; i++) await p.page.waitForResponse((r) => new URL(r.url()).pathname === '/channels/t/terminals' && r.request().method() === 'GET');
  assert.strictEqual(await p.page.innerText('#cc-status'), said);
  assert.strictEqual(await p.page.getAttribute('#cc-status', 'data-state'), 'off');
  assert.ok(await status.isVisible());
  assert.deepStrictEqual(errorsBut(p, 400, '/channels/t/terminals'), [], 'only the 400 for the missing folder');
});

pageTest('the page draws the person the relay gives each session, whatever this browser kept', get, async (p) => {
  // What pages kept before the relay seated sessions (T-177): another session promised the first free person.
  await p.open();
  const free = (await p.page.evaluate(() => window.run.do({ action: 'state' }).then((r) => r.state.workers))).filter((x) => !x.lead && !x.session);
  assert.ok(free.length > 1, 'enough free people to show it');
  await p.page.evaluate((who) => localStorage.setItem('office.seats', JSON.stringify({ gone0000: { who, at: Date.now() } })), free[0].id);
  await p.page.reload(); await p.page.locator('#relay-status[data-state="on"]').waitFor();
  await p.page.waitForFunction(() => !/^Starting/.test(document.getElementById('cc-status').textContent));
  const t = await addWorker(p, makeRepo(o.R.home, 'seat-repo'), false);
  assert.strictEqual(t.seat, free[0].id, 'the relay gives the first free person, and nothing a browser kept steers it');
  assert.strictEqual((await p.page.innerText('#cc-title')).replace(/^Claude Code · /, ''), t.who, 'the panel names the person the relay gave');
  // Every session the relay runs is drawn at the person the relay says, on this page.
  const byTerminal = (rows) => rows.slice().sort((a, b) => a[0].localeCompare(b[0]));
  // A desk is a look, and the person there goes by the name the relay gave its session (relay/seats.ts).
  const relayRows = (await o.R.call('GET', '/terminals')).body.terminals.map((x) => [x.id, x.seat, x.who]);
  await p.page.waitForFunction((n) => window.run.state().workers.filter((w) => w.session && w.session.terminal).length === n, relayRows.length);
  const drawn = await p.page.evaluate(() => window.run.state().workers.filter((w) => w.session && w.session.terminal).map((w) => [w.session.terminal, w.id, w.name]));
  assert.deepStrictEqual(byTerminal(drawn), byTerminal(relayRows));
  assert.notStrictEqual(t.who, free[0].name, 'a name from the pool, not the desk\'s own');
  await p.page.locator('#cards .desk', { hasText: t.who }).waitFor();
  assert.strictEqual(await p.page.evaluate(() => localStorage.getItem('office.seats')), null, 'the page keeps no seats of its own');
  assert.deepStrictEqual(p.errors, []);
});

pageTest('Get a review uses the PR a session opened from your own terminal, once you resume it here (T-59)', get, async (p) => {
  await p.open();
  const sid = '5e550000-0000-4000-8000-00000000c0de', pr = 'https://github.com/o/r/pull/7';
  // A session from your own terminal opens a PR. It has no terminal here, and only the page hears this hook.
  await p.page.evaluate(([id, url]) => window.run.do({ action: 'hook', event: { hook_event_name: 'PostToolUse', session_id: id, tool_name: 'Bash', pr_url: url } }), [sid, pr]);
  await p.page.fill('#cc-resume', sid);
  const t = await addWorker(p, makeRepo(o.R.home, 'hook-pr-repo'), true);
  assert.strictEqual(t.sessionId, sid, 'the room resumed that session');
  assert.ok(!(t.work || {}).pr, 'the relay has no PR for it');
  const sent = p.page.waitForRequest((r) => new URL(r.url()).pathname === '/channels/t/checkouts' && r.method() === 'POST');
  await p.page.click('#cc-review');
  const body = JSON.parse((await sent).postData());
  assert.deepStrictEqual([body.pr, body.from], [pr, t.cwd], 'a review of the PR it opened, not of its folder');
});

// Under load the browser can send a scroll event right after the room draws a session's replay, and xterm then
// takes it for a person scrolling up and stops following the output. This sends that event, with a scroll position a row from the top.
function strayScroll() {
  let T;
  Object.defineProperty(window, 'Terminal', { configurable: true, get: () => T, set: (v) => {
    T = v;
    const write = v.prototype.write;
    v.prototype.write = function (data, done) {
      if (!done) return write.call(this, data);
      return write.call(this, data, () => { done(); requestAnimationFrame(() => requestAnimationFrame(() => { document.querySelector('#cc-term .xterm-viewport').scrollTop = 23; })); });
    };
  } });
}

pageTest('a session shows its newest output after its replay, even when a stray scroll event comes right after', get, async (p) => {
  await p.page.addInitScript(strayScroll);
  await p.open();
  const w = await addWorker(p, makeRepo(o.R.home, 'scroll-repo'), false);
  try {
    await p.page.locator('#cc-term .xterm-rows', { hasText: 'office play:' }).waitFor();
    await p.page.click('#cc-term');
    await p.page.keyboard.type('after the replay');
    await p.page.keyboard.press('Enter');
    await p.page.locator('#cc-term .xterm-rows', { hasText: 'GOT[after the replay]' }).waitFor();
    assert.deepStrictEqual(p.errors, []);
  } finally {
    await stopAll(w);
  }
});

pageTest('scrolling the terminal up by hand keeps it there while more output comes, and typing brings it back', get, async (p) => {
  await p.open();
  const w = await addWorker(p, makeRepo(o.R.home, 'hand-repo'), false);
  const away = () => p.page.evaluate(() => { const v = document.querySelector('#cc-term .xterm-viewport'); return v.scrollHeight - v.clientHeight - v.scrollTop; });
  try {
    assert.strictEqual((await o.R.call('POST', '/terminals/' + w.id + '/input', { data: '/env\r' })).status, 200);
    await p.page.locator('#cc-term .xterm-rows', { hasText: 'ENV-END' }).waitFor();
    await p.page.waitForFunction(() => { const v = document.querySelector('#cc-term .xterm-viewport'); return v.scrollHeight > v.clientHeight && v.scrollHeight - v.clientHeight - v.scrollTop < 2; });
    const box = await p.page.locator('#cc-term').boundingBox();
    await p.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await p.page.mouse.wheel(0, -100000);
    await p.page.waitForFunction(() => { const v = document.querySelector('#cc-term .xterm-viewport'); return v.scrollHeight - v.clientHeight - v.scrollTop > 100; });
    const height = await p.page.evaluate(() => document.querySelector('#cc-term .xterm-viewport').scrollHeight);
    assert.strictEqual((await o.R.call('POST', '/terminals/' + w.id + '/input', { data: 'sent from elsewhere\r' })).status, 200);
    await p.page.waitForFunction((h) => document.querySelector('#cc-term .xterm-viewport').scrollHeight > h, height);
    assert.ok(await away() > 100, 'the person scrolled up, so new output leaves it there');
    await p.page.click('#cc-term');
    await p.page.keyboard.type('back');
    await p.page.waitForFunction(() => { const v = document.querySelector('#cc-term .xterm-viewport'); return v.scrollHeight - v.clientHeight - v.scrollTop < 2; });
  } finally {
    await stopAll(w);
  }
});

pageTest('keys typed in the panel reach the session over the stream, with no POST to its input route (T-648)', get, async (p) => {
  const sockets = [], posts = [];
  p.page.on('websocket', (ws) => sockets.push(ws.url()));
  p.page.on('request', (r) => { if (/\/input$/.test(r.url())) posts.push(r.url()); });
  await p.open();
  const w = await addWorker(p, makeRepo(o.R.home, 'stream-repo'), false);
  try {
    await p.page.click('#cc-term');
    await p.page.keyboard.type('over the socket', { delay: 10 });
    await p.page.keyboard.press('Enter');
    await p.page.locator('#cc-term .xterm-rows', { hasText: 'GOT[over the socket]' }).waitFor();
    assert.ok(sockets.some((u) => /\/terminals\/[0-9a-f]{12}\/keys\?ticket=[\w-]{32}$/.test(u)), 'the page opened the stream: ' + JSON.stringify(sockets));
    assert.deepStrictEqual(posts, [], 'no key went by POST');
    assert.deepStrictEqual(p.errors, []);
  } finally {
    await stopAll(w);
  }
});

pageTest('when the stream is refused, the keys go by POST, and the page does not ask for the stream again for each key (T-648)', get, async (p) => {
  const sockets = [], posts = [];
  await refuseStream(p.page);
  p.page.on('websocket', (ws) => sockets.push(ws.url()));
  p.page.on('request', (r) => { if (/\/input$/.test(r.url())) posts.push(r.url()); });
  await p.open();
  const w = await addWorker(p, makeRepo(o.R.home, 'refused-repo'), false);
  try {
    await p.page.click('#cc-term');
    await p.page.keyboard.type('by post after a refusal', { delay: 10 });
    await p.page.keyboard.press('Enter');
    await p.page.locator('#cc-term .xterm-rows', { hasText: 'GOT[by post after a refusal]' }).waitFor();
    assert.ok(posts.length > 0, 'the keys went by POST');
    assert.strictEqual(sockets.filter((u) => u.includes(w.id)).length, 1, 'the page asked once for this session, and was refused: ' + JSON.stringify(sockets));
    p.errors = p.errors.filter((e) => !/WebSocket connection|Failed to load resource|ERR_/.test(e));
    assert.deepStrictEqual(p.errors, []);
  } finally {
    await stopAll(w);
  }
});
