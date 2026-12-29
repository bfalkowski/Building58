// About this room, on the page (relay/about.ts has GET /about). The Settings tab "About this room" shows every
// group, read only, with the warnings on top and "Copy for a bug report", which copies the same lines as plain
// text. It reads GET /about each time the tab opens. The Metrics page shows the Build and Runtime groups in its
// "This room" card. OfficeAbout.lines(about) gives the groups, each { group, rows }, and OfficeAbout.text(about) the copied text, so
// both places and the test read the same words. Nothing here holds a key: the route sends names and versions.
(function () {
  'use strict';
  const channel = new URLSearchParams(location.search).get('channel');
  const url = location.origin + '/channels/' + encodeURIComponent(channel || '') + '/about';
  const or = (v, none) => (v === null || v === undefined || v === '' ? none || 'not known' : String(v));
  const when = (iso) => (iso ? iso.replace('T', ' ').replace(/\.\d+Z$/, ' UTC').replace(/Z$/, ' UTC') : 'not known');
  const yes = (b) => (b ? 'on' : 'off');

  function lines(a) {
    const b = a.build || {}, r = a.runtime || {}, w = a.where || {}, id = a.identity || {}, u = a.uptime || {}, s = a.safety || {};
    const relay = b.relay || {}, cc = r.claudeCode;
    return [
      { group: 'Build', rows: [
        ['Relay code', relay.commit ? relay.tag + ' (' + relay.commit + ', ' + or(relay.branch) + ')' : 'not a git folder'],
        ['Image', b.image ? b.image.tag + ' (' + b.image.commit + ')' : 'none: not in a container'],
        ['package.json', or(b.packageVersion) + (b.versionMismatch ? ', which disagrees with the tag' : '')],
        ['Update', b.update ? 'an Update is ' + b.update : 'none under way']
      ] },
      { group: 'Runtime', rows: [
        ['Bun', or(r.bun, 'not running on Bun')],
        ['Node', or(r.node)],
        ['Claude Code', cc ? cc.version + (cc.tested ? ', tested' : ', not tested: the room was tested with ' + cc.oldest + ' to ' + cc.newest) : 'not read yet']
      ].concat((r.plugins || []).map((p) => ['Plugin ' + p.id, p.versions.join(', ') + (p.pinned ? (p.ok ? ', the pinned version' : ', but plugins.json pins ' + p.pinned) : '')])) },
      { group: 'Where it runs', rows: [
        ['Place', w.container ? 'a container' : 'this computer'],
        ['Host', w.host || (w.container ? 'a container cannot see its host: set ROOM_HOST in .env to name it' : 'not known')],
        ['Processor', or(w.platform) + ' ' + or(w.arch) + ', ' + or(w.cpusSeen) + ' cores seen'],
        ['Limits', w.container ? or(w.memoryGb, 'no') + ' GB memory, ' + or(w.cpus, 'no') + ' CPUs' : 'none: not in a container']
      ].concat((w.repos || []).flatMap((x) => [['Repo ' + x.name, x.dir], ['Setup file of ' + x.name, x.setupFile ? x.setupFile : 'none: no room-setup.json, so a new checkout gets node_modules linked and a stub .env']])) },
      { group: 'Identity', rows: [
        ['GitHub', id.github ? id.github.login + (id.github.kind === 'app' ? ', the room\'s GitHub App' : ', a person\'s login') : 'not signed in'],
        ['Claude sign-in', id.claude === 'oauth' ? 'a sign-in token (OAuth)' : id.claude === 'api' ? 'an API key' : 'Claude Code\'s own login']
      ] },
      { group: 'Uptime', rows: [
        ['Container started', when(u.container)],
        ['Relay started', when(u.relay) + (u.relayReloads ? ', after ' + u.relayReloads + ' reloads' : '')],
        ['Session host started', when(u.sessionHost)]
      ] },
      { group: 'Safety', rows: [
        ['Rollback', yes(s.rollback) + (s.goodCommit ? ', last good commit ' + s.goodCommit : '')],
        ['Trust level', s.trustLevel === null || s.trustLevel === undefined ? 'the switches match no level' : s.trustLevel + ', ' + s.trustName],
        ['Paused', s.paused ? 'yes' : 'no'],
        ['Tickets at once', or(s.ticketsAtOnce)],
        ['WIP limit', or(s.wipLimit)],
        ['Merges a day', or(s.mergesADay)]
      ] }
    ];
  }

  function text(a) {
    const out = ['About this room, read ' + when(a.at)];
    for (const w of a.warnings || []) out.push('Warning: ' + w);
    for (const { group, rows } of lines(a)) { out.push('', group); for (const [k, v] of rows) out.push('  ' + k + ': ' + v); }
    return out.join('\n');
  }

  function el(tag, cls, words) { const e = document.createElement(tag); if (cls) e.className = cls; if (words !== undefined) e.textContent = words; return e; }

  function draw(box, a, only) {
    box.replaceChildren();
    for (const w of only ? [] : a.warnings || []) box.append(el('p', 'about-warn', 'Warning: ' + w));
    for (const { group, rows } of lines(a)) {
      if (only && !only.includes(group)) continue;
      box.append(el('h4', 'about-group', group));
      const dl = el('dl', 'about-list');
      for (const [k, v] of rows) { dl.append(el('dt', '', k), el('dd', '', v)); }
      box.append(dl);
    }
  }

  async function read() {
    try { const r = await fetch(url); const j = await r.json(); return r.ok && j.ok ? j : { error: j.message || 'The relay did not answer.' }; } catch (e) { return { error: 'The relay did not answer.' }; }
  }

  async function show(box, only, copy) {
    box.textContent = 'Reading…';
    const a = await read();
    if (a.error) { box.textContent = a.error; return; }
    draw(box, a, only);
    if (copy) copy.onclick = () => navigator.clipboard.writeText(text(a)).then(() => { copy.textContent = 'Copied'; }, () => { copy.textContent = 'Could not copy'; });
  }

  Object.assign(window, { OfficeAbout: { lines, text } });
  if (!channel) return;
  const panel = document.getElementById('set-panel-about'), box = document.getElementById('set-about'), copy = document.getElementById('set-about-copy');
  if (panel && box) new MutationObserver(() => { if (!panel.hidden) { if (copy) copy.textContent = 'Copy for a bug report'; show(box, null, copy); } }).observe(panel, { attributes: true, attributeFilter: ['hidden'] });
  const card = document.getElementById('this-room');
  if (card) show(card, ['Build', 'Runtime']);
})();
