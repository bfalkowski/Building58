// The Metrics page (office/metrics.html): asks GET /metrics of the relay for 1, 7 or 30 days and draws each
// chart as plain SVG, with its own legend, a Table of the same numbers, and a number on hover. A chart with
// no data says "No data yet".
(function () {
  'use strict';
  var params = new URLSearchParams(location.search);
  var channel = params.get('channel');
  var NS = 'http://www.w3.org/2000/svg';
  var SERIES = ['--s1', '--s2', '--s3', '--s4', '--s5', '--s6'].map(function (v) { return 'var(' + v + ')'; });
  var $ = function (id) { return document.getElementById(id); };
  var grid = $('grid'), tiles = $('tiles'), tip = $('tip'), status = $('status');
  var range = '7d', data = null;

  function el(tag, attrs, parent) {
    var e = document.createElementNS(NS, tag);
    for (var k in attrs) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function hoursText(h) { return h >= 1 ? (Math.round(h * 10) / 10) + ' h' : Math.round(h * 60) + ' min'; }
  function minutesText(m) { return m === null || m === undefined ? 'none' : hoursText(m / 60); }
  function dayText(d) { return Number(d.slice(5, 7)) + '/' + Number(d.slice(8, 10)); }
  function timeText(at) { return range === '1d' ? at.slice(11, 16) : Number(at.slice(5, 7)) + '/' + Number(at.slice(8, 10)) + ' ' + at.slice(11, 13) + 'h'; }
  function sum(list) { return list.reduce(function (a, b) { return a + b; }, 0); }

  function showTip(ev, title, rows) {
    tip.innerHTML = '<b>' + esc(title) + '</b>' + rows.map(function (r) {
      return '<div class="row"><span>' + (r.c ? '<i style="background:' + r.c + '"></i>' : '') + esc(r.k) + '</span><span class="n">' + esc(r.v) + '</span></div>';
    }).join('');
    tip.hidden = false;
    tip.style.left = Math.max(4, Math.min(ev.clientX + 14, innerWidth - tip.offsetWidth - 8)) + 'px';
    tip.style.top = Math.max(4, Math.min(ev.clientY + 14, innerHeight - tip.offsetHeight - 8)) + 'px';
  }
  function hideTip() { tip.hidden = true; }

  function card(id, title, question, wide) {
    var c = document.createElement('section');
    c.className = 'card' + (wide ? ' wide' : '');
    c.id = 'chart-' + id;
    c.dataset.chart = id;
    c.innerHTML = '<header><div><h2>' + esc(title) + '</h2><p class="q">' + esc(question) + '</p></div><button class="tbl-btn" type="button" hidden>Table</button></header>';
    grid.appendChild(c);
    c.W = Math.max(260, Math.round(c.clientWidth - 28));
    return c;
  }
  function legend(c, names, colors) {
    var l = document.createElement('div');
    l.className = 'legend';
    l.innerHTML = names.map(function (n, i) { return '<span><i style="background:' + ((colors && colors[i]) || SERIES[i]) + '"></i>' + esc(n) + '</span>'; }).join('');
    c.appendChild(l);
  }
  function empty(c, words) {
    c.dataset.empty = '1';
    var d = document.createElement('div');
    d.className = 'empty';
    d.textContent = words || 'No data yet';
    c.appendChild(d);
  }
  function table(c, head, rows) {
    var t = document.createElement('table'), b = c.querySelector('.tbl-btn');
    t.className = 'data';
    t.hidden = true;
    t.innerHTML = '<tr>' + head.map(function (h) { return '<th>' + esc(h) + '</th>'; }).join('') + '</tr>' + rows.map(function (r) { return '<tr>' + r.map(function (x) { return '<td>' + esc(x) + '</td>'; }).join('') + '</tr>'; }).join('');
    c.appendChild(t);
    b.hidden = false;
    b.addEventListener('click', function () {
      t.hidden = !t.hidden;
      b.textContent = t.hidden ? 'Table' : 'Chart';
      c.querySelectorAll('svg, .legend, .dora').forEach(function (x) { x.style.display = t.hidden ? '' : 'none'; });
    });
  }
  function axis(svg, W, H, L, B, T, max, steps, fmt) {
    var y = function (v) { return H - B - (v / max) * (H - B - T); };
    for (var g = 0; g <= steps; g++) {
      var v = max * g / steps;
      el('line', { x1: L, x2: W, y1: y(v), y2: y(v), class: g ? 'gl' : 'ax' }, svg);
      el('text', { x: L - 6, y: y(v) + 4, 'text-anchor': 'end' }, svg).textContent = fmt(v);
    }
    return y;
  }
  function niceMax(top, whole) {
    var max = top * 1.1 || 1;
    return whole ? Math.max(4, Math.ceil(max / 4) * 4) : max;
  }

  function stackedBars(c, labels, series, fmt, options) {
    var o = options || {}, W = c.W, H = 200, L = 38, B = 22, T = 8, n = labels.length;
    var totals = labels.map(function (_, i) { return sum(series.map(function (s) { return s.vals[i]; })); });
    var max = niceMax(Math.max.apply(null, totals.concat(o.line ? [o.line.value] : [])), o.whole);
    var svg = el('svg', { viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': c.querySelector('h2').textContent }, c);
    var y = axis(svg, W, H, L, B, T, max, 4, function (v) { return o.whole ? String(Math.round(v)) : String(Math.round(v * 10) / 10); });
    var bw = (W - L) / n, w = Math.max(3, Math.min(26, bw * 0.62)), every = Math.ceil(n / Math.max(3, Math.floor((W - L) / 56)));
    labels.forEach(function (lab, i) {
      var cx = L + bw * i + bw / 2, acc = 0, hl = el('rect', { x: cx - bw / 2, y: T, width: bw, height: H - B - T, class: 'hl' }, svg);
      series.forEach(function (s, k) {
        var v = s.vals[i];
        if (!v) return;
        var y0 = y(acc), y1 = y(acc + v);
        acc += v;
        el('rect', { x: cx - w / 2, y: y1, width: w, height: Math.max(1, y0 - y1 - (k ? 1 : 0)), rx: 2, fill: SERIES[k], class: 'mark', 'data-series': s.name }, svg);
      });
      if (i % every === 0) el('text', { x: cx, y: H - 6, 'text-anchor': 'middle' }, svg).textContent = lab;
      var hit = el('rect', { x: cx - bw / 2, y: T, width: bw, height: H - B - T, class: 'hit' }, svg);
      hit.addEventListener('pointermove', function (ev) {
        hl.classList.add('on');
        var rows = series.map(function (s, k) { return { k: s.name, v: fmt(s.vals[i]), c: SERIES[k] }; });
        if (series.length > 1) rows.push({ k: 'Total', v: fmt(totals[i]) });
        if (o.line) rows.push({ k: o.line.name, v: fmt(o.line.value) });
        (o.extra ? o.extra(i) : []).forEach(function (r) { rows.push(r); });
        showTip(ev, lab, rows);
      });
      hit.addEventListener('pointerleave', function () { hl.classList.remove('on'); hideTip(); });
    });
    if (o.line) {
      el('line', { x1: L, x2: W, y1: y(o.line.value), y2: y(o.line.value), stroke: 'var(--pane-strong)', 'stroke-width': 2, 'stroke-dasharray': '5 4', 'pointer-events': 'none' }, svg);
      el('text', { x: L + 4, y: y(o.line.value) - 6, class: 'lbl' }, svg).textContent = o.line.name;
    }
  }

  function hBars(c, rows, fmt, color) {
    var W = c.W, narrow = W < 460, pair = rows.some(function (r) { return r.v2 !== undefined; });
    var barH = narrow ? 14 : 12, rowH = (narrow ? 42 : 26) + (pair ? barH + 2 : 0), L = narrow ? 0 : Math.min(190, Math.round(W * 0.36)), H = rows.length * rowH + 6;
    var max = Math.max.apply(null, rows.map(function (r) { return Math.max(r.v, r.v2 || 0); }).concat([0])) * 1.15 || 1;
    var svg = el('svg', { viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': c.querySelector('h2').textContent }, c);
    rows.forEach(function (r, i) {
      var y = i * rowH + 4, room = W - L - 56, by = narrow ? y + 18 : y + 4;
      var hl = el('rect', { x: 0, y: y, width: W, height: rowH - 2, class: 'hl' }, svg);
      if (narrow) el('text', { x: 2, y: y + 12, class: 'lbl' }, svg).textContent = r.k;
      else el('text', { x: L - 8, y: y + (pair ? 14 : 16), 'text-anchor': 'end', class: 'lbl' }, svg).textContent = r.k;
      [[r.v, r.c || color || SERIES[0], by, r.k], [r.v2, r.c2, by + barH + 2, r.k + ' by hand']].forEach(function (b) {
        if (b[0] === undefined) return;
        var w = Math.max(2, (b[0] / max) * room), h = pair ? barH : (narrow ? 14 : rowH - 10);
        el('rect', { x: L, y: b[2], width: w, height: h, rx: 3, fill: b[1], class: 'mark', 'data-series': b[3] }, svg);
        el('text', { x: L + w + 6, y: b[2] + Math.min(h, 12) - (pair ? 1 : 0) }, svg).textContent = fmt(b[0]);
      });
      var hit = el('rect', { x: 0, y: y, width: W, height: rowH - 2, class: 'hit' }, svg);
      hit.addEventListener('pointermove', function (ev) { hl.classList.add('on'); showTip(ev, r.k, (r.tip || [{ k: r.unit || 'Total', v: fmt(r.v) }]).concat(r.extra || [])); });
      hit.addEventListener('pointerleave', function () { hl.classList.remove('on'); hideTip(); });
    });
  }

  function areaIndex(svg, ev, W, L, n) {
    var r = svg.getBoundingClientRect(), px = (ev.clientX - r.left) * W / r.width;
    return Math.max(0, Math.min(n - 1, Math.round((px - L) / (W - L) * (n - 1))));
  }
  function stackedArea(c, xs, series, max, fmt) {
    var W = c.W, H = 190, L = 38, B = 22, T = 8, n = xs.length;
    var svg = el('svg', { viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': c.querySelector('h2').textContent }, c);
    var x = function (i) { return n === 1 ? L + (W - L) / 2 : L + (W - L) * i / (n - 1); };
    var y = axis(svg, W, H, L, B, T, max, 3, function (v) { return String(Math.round(v)); });
    var base = xs.map(function () { return 0; });
    series.forEach(function (s, k) {
      var top = s.vals.map(function (v, i) { return base[i] + v; });
      var pad = n === 1 ? 6 : 0;
      var d = 'M' + top.map(function (v, i) { return (x(i) - pad) + ',' + y(v); }).join('L') + (pad ? 'L' + (x(0) + pad) + ',' + y(top[0]) : '') + 'L' + (pad ? (x(0) + pad) + ',' + y(base[0]) + 'L' : '') + base.map(function (v, i) { return (x(i) - pad) + ',' + y(v); }).reverse().join('L') + 'Z';
      el('path', { d: d, fill: s.color || SERIES[k], 'fill-opacity': s.color ? 1 : 0.9, stroke: 'var(--pane)', 'stroke-width': 1.5, 'stroke-linejoin': 'round', class: 'mark', 'data-series': s.name }, svg);
      top.forEach(function (v, i) { base[i] = v; });
    });
    var every = Math.ceil(n / Math.max(3, Math.floor((W - L) / 70)));
    xs.forEach(function (lab, i) { if (i % every === 0) el('text', { x: x(i), y: H - 6, 'text-anchor': 'middle' }, svg).textContent = lab; });
    var cross = el('line', { y1: T, y2: H - B, stroke: 'var(--pane-strong)', 'stroke-width': 1, opacity: 0 }, svg);
    var hit = el('rect', { x: L, y: T, width: W - L, height: H - B - T, class: 'hit' }, svg);
    hit.addEventListener('pointermove', function (ev) {
      var i = areaIndex(svg, ev, W, L, n);
      cross.setAttribute('x1', x(i)); cross.setAttribute('x2', x(i)); cross.setAttribute('opacity', 0.6);
      showTip(ev, xs[i], series.map(function (s, k) { return { k: s.name, v: fmt(s.vals[i]), c: s.color || SERIES[k] }; }).reverse());
    });
    hit.addEventListener('pointerleave', function () { cross.setAttribute('opacity', 0); hideTip(); });
  }
  function lineChart(c, xs, vals, max, fmt, name, color) {
    var W = c.W, H = 150, L = 44, B = 22, T = 8, n = xs.length;
    var svg = el('svg', { viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': c.querySelector('h2').textContent }, c);
    var x = function (i) { return n === 1 ? L + (W - L) / 2 : L + (W - L) * i / (n - 1); };
    var y = axis(svg, W, H, L, B, T, max, 2, fmt);
    el('polyline', { points: vals.map(function (v, i) { return x(i) + ',' + y(v); }).join(' '), fill: 'none', stroke: color, 'stroke-width': 2, 'stroke-linejoin': 'round', class: 'mark', 'data-series': name }, svg);
    var every = Math.ceil(n / Math.max(3, Math.floor((W - L) / 70)));
    xs.forEach(function (lab, i) { if (i % every === 0) el('text', { x: x(i), y: H - 6, 'text-anchor': 'middle' }, svg).textContent = lab; });
    var cross = el('line', { y1: T, y2: H - B, stroke: 'var(--pane-strong)', 'stroke-width': 1, opacity: 0 }, svg);
    var dot = el('circle', { r: 4, fill: color, stroke: 'var(--pane)', 'stroke-width': 2, opacity: 0 }, svg);
    var hit = el('rect', { x: L, y: T, width: W - L, height: H - B - T, class: 'hit' }, svg);
    hit.addEventListener('pointermove', function (ev) {
      var i = areaIndex(svg, ev, W, L, n);
      cross.setAttribute('x1', x(i)); cross.setAttribute('x2', x(i)); cross.setAttribute('opacity', 0.6);
      dot.setAttribute('cx', x(i)); dot.setAttribute('cy', y(vals[i])); dot.setAttribute('opacity', 1);
      showTip(ev, xs[i], [{ k: name, v: fmt(vals[i]), c: color }]);
    });
    hit.addEventListener('pointerleave', function () { cross.setAttribute('opacity', 0); dot.setAttribute('opacity', 0); hideTip(); });
  }

  function memoryChart(c, xs, pts, max, fmt, mainOf) {
    var W = c.W, H = 150, L = 44, B = 22, T = 8, n = xs.length;
    var svg = el('svg', { viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': c.querySelector('h2').textContent }, c);
    var x = function (i) { return n === 1 ? L + (W - L) / 2 : L + (W - L) * i / (n - 1); };
    var y = axis(svg, W, H, L, B, T, max, 2, fmt);
    var top = pts.map(function (p, i) { return x(i) + ',' + y(p.memoryMb); }), base = pts.map(function (p, i) { return x(i) + ',' + y(mainOf(p)); });
    el('polygon', { points: top.concat(base.slice().reverse()).join(' '), fill: SERIES[2], opacity: 0.25, class: 'mark', 'data-series': 'File cache' }, svg);
    el('polyline', { points: pts.map(function (p, i) { return x(i) + ',' + y(p.limitMb); }).join(' '), fill: 'none', stroke: 'var(--pane-strong)', 'stroke-width': 1, 'stroke-dasharray': '4 3' }, svg);
    el('polyline', { points: base.join(' '), fill: 'none', stroke: SERIES[2], 'stroke-width': 2, 'stroke-linejoin': 'round', class: 'mark', 'data-series': 'Program memory' }, svg);
    pts.forEach(function (p, i) { if (p.killed) el('circle', { cx: x(i), cy: y(mainOf(p)), r: 5, fill: '#d33', class: 'kill' }, svg); });
    var every = Math.ceil(n / Math.max(3, Math.floor((W - L) / 70)));
    xs.forEach(function (lab, i) { if (i % every === 0) el('text', { x: x(i), y: H - 6, 'text-anchor': 'middle' }, svg).textContent = lab; });
    var cross = el('line', { y1: T, y2: H - B, stroke: 'var(--pane-strong)', 'stroke-width': 1, opacity: 0 }, svg);
    var hit = el('rect', { x: L, y: T, width: W - L, height: H - B - T, class: 'hit' }, svg);
    hit.addEventListener('pointermove', function (ev) {
      var i = areaIndex(svg, ev, W, L, n), p = pts[i];
      cross.setAttribute('x1', x(i)); cross.setAttribute('x2', x(i)); cross.setAttribute('opacity', 0.6);
      var rows = [{ k: p.programMb === null ? 'Total (no split kept)' : 'Program memory', v: fmt(mainOf(p)), c: SERIES[2] }];
      if (p.cacheMb !== null) rows.push({ k: 'File cache', v: fmt(p.cacheMb), c: SERIES[2] });
      rows.push({ k: 'Limit', v: fmt(p.limitMb), c: 'var(--pane-strong)' });
      if (p.killed) rows.push({ k: 'Killed', v: 'a program', c: '#d33' });
      showTip(ev, xs[i], rows);
    });
    hit.addEventListener('pointerleave', function () { cross.setAttribute('opacity', 0); hideTip(); });
  }

  function skillRoles(k) {
    if (!k.sessions) return 'no sessions seen';
    return Object.keys(k.roles).filter(function (r) { return k.roles[r].sessions; }).map(function (r) { return r + ' ' + k.roles[r].calls + ' in ' + k.roles[r].sessions; }).join(', ');
  }

  function skillNames(k) {
    var parts = Object.keys(k.names || {}).map(function (r) {
      var by = k.names[r], list = Object.keys(by).sort(function (a, b) { return by[b] - by[a] || (a < b ? -1 : 1); });
      return list.length ? r + ': ' + list.map(function (n) { return n + ' ' + by[n]; }).join(', ') : '';
    }).filter(Boolean);
    return parts.length ? parts.join('; ') : 'no skill called';
  }

  function verifyOwedText(v) {
    if (!v || !v.sessions) return 'no Dev sessions seen';
    return v.ran + ' of ' + v.owed + ' Dev sessions that changed office/ or relay/ ran verify, of ' + v.sessions + ' Dev sessions';
  }

  function briefEvalText(b) {
    if (!b || !b.available) return 'not run yet';
    return b.passed + ' of ' + b.total + ' passed, score ' + b.score + (b.on ? ' on ' + b.on : '');
  }

  function drawTiles(d) {
    var n = d.numbers;
    var list = [
      ['Merged', String(n.merged), 'in ' + d.days + (d.days === 1 ? ' day' : ' days')],
      ['Median time per ticket', minutesText(n.medianMinutes), 'start to merge'],
      ['Waiting on you', hoursText(n.waitingOnYouHours), 'all waits in the range'],
      ['Stalled', hoursText(n.stalledHours), 'detected by the room'],
      ['Jams fixed by hand', String(n.jamsFixedByHand), 'in the jam log'],
      ['Clean first try', n.noHelpShare === null ? 'none yet' : Math.round(n.noHelpShare) + '%', 'merged by Autopilot, no review sent it back, never blocked'],
      ['Merged with no person', n.noPersonShare === null ? 'none yet' : Math.round(n.noPersonShare) + '%', 'merged by Autopilot, no hand-over, no jam fixed by hand'],
      ['Skill calls', String(d.skills.calls), skillRoles(d.skills)],
      ['Skill calls by name', String(d.skills.calls), skillNames(d.skills)],
      ['Verify when owed', d.skills.verifyOwed && d.skills.verifyOwed.owed ? Math.round(100 * d.skills.verifyOwed.ran / d.skills.verifyOwed.owed) + '%' : 'none yet', verifyOwedText(d.skills.verifyOwed)],
      ['PRs with no self-review', d.skills.selfReview.share === null ? 'none yet' : Math.round(d.skills.selfReview.share) + '%', d.skills.selfReview.without + ' of ' + d.skills.selfReview.prs + ' Dev PRs, no code-review before gh pr create'],
      ['PM-brief eval', briefEvalText(d.briefEval), 'last report, run by hand']
    ];
    tiles.innerHTML = list.map(function (t) { return '<div class="tile"><div class="k">' + esc(t[0]) + '</div><div class="v">' + esc(t[1]) + '</div><div class="d">' + esc(t[2]) + '</div></div>'; }).join('');
  }

  function drawWakes(d) {
    var x = d.wakes, c = card('wakes', 'What wakes the Lead and the PM', 'Each step re-reads the whole conversation from the cache, so a prompt costs as much as the context is big. Steps are grouped under the prompt that started their turn. Cost is an estimate at list prices.', true);
    var rows = [], sessions = [];
    ['lead', 'pm'].forEach(function (r) {
      x.roles[r].groups.forEach(function (g) { rows.push([r, g.group + (g.kind ? ' (' + g.kind + ')' : ''), g.turns, g.steps, g.cacheRead, g.cacheWrite, g.output, '$' + g.usd.toFixed(2)]); });
      x.roles[r].sessions.forEach(function (s) { sessions.push([r, s.at.slice(0, 16).replace('T', ' '), s.steps, s.medianContext, s.maxContext, s.compactions]); });
    });
    if (!rows.length) return empty(c, 'No data yet. A Lead or PM session shows here once the relay has read it.');
    var box = document.createElement('div');
    box.innerHTML = '<table class="data">' + '<tr>' + ['Role', 'Woken by', 'Turns', 'Steps', 'Cache read', 'Cache write', 'Output', 'Est. cost'].map(function (h) { return '<th>' + esc(h) + '</th>'; }).join('') + '</tr>' + rows.map(function (r) { return '<tr>' + r.map(function (v) { return '<td>' + esc(typeof v === 'number' ? v.toLocaleString() : v) + '</td>'; }).join('') + '</tr>'; }).join('') + '</table>' +
      '<p class="q">Per session: the median and largest context of a step, and compactions.</p><table class="data">' + '<tr>' + ['Role', 'Started', 'Steps', 'Median context', 'Largest context', 'Compactions'].map(function (h) { return '<th>' + esc(h) + '</th>'; }).join('') + '</tr>' + sessions.map(function (r) { return '<tr>' + r.map(function (v) { return '<td>' + esc(typeof v === 'number' ? v.toLocaleString() : v) + '</td>'; }).join('') + '</tr>'; }).join('') + '</table>';
    c.appendChild(box);
  }

  function drawTraces(d) {
    var x = d.traces, c = card('traces', 'Dev failure modes, share of sessions per day', 'Each row is the share of that day\'s Dev sessions that had the failure at least once, counted from the transcripts. A fix shows as a drop.', true);
    if (!x.sessions) return empty(c, 'No data yet. A Dev session shows here once the relay has read its transcript.');
    var keys = Object.keys(x.keys), n = x.days.length, W = c.W, L = Math.min(250, Math.round(W * 0.4)), RH = 34, H = keys.length * RH + 4;
    var svg = el('svg', { viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': c.querySelector('h2').textContent }, c);
    var bw = (W - L - 60) / n;
    keys.forEach(function (k, r) {
      var top = r * RH + 2, t = x.totals[k];
      el('text', { x: L - 8, y: top + 20, 'text-anchor': 'end', class: 'lbl' }, svg).textContent = x.keys[k];
      el('text', { x: W - 4, y: top + 20, 'text-anchor': 'end' }, svg).textContent = t.share === null ? '' : t.share + '%';
      x.days.forEach(function (day, i) {
        var share = day[k + 'Share'], bx = L + bw * i, h = share ? Math.max(2, share / 100 * (RH - 6)) : 0;
        var hl = el('rect', { x: bx, y: top, width: bw, height: RH - 4, class: 'hl' }, svg);
        if (h) el('rect', { x: bx + 1, y: top + RH - 4 - h, width: Math.max(1, bw - 2), height: h, rx: 2, fill: SERIES[r % SERIES.length], class: 'mark', 'data-series': x.keys[k] }, svg);
        var hit = el('rect', { x: bx, y: top, width: bw, height: RH - 4, class: 'hit' }, svg);
        hit.addEventListener('pointermove', function (ev) {
          hl.classList.add('on');
          showTip(ev, dayText(day.day) + ': ' + x.keys[k], [{ k: 'Sessions with it', v: day[k] + ' of ' + day.sessions }, { k: 'Share', v: share === null ? 'no sessions' : share + '%' }]);
        });
        hit.addEventListener('pointerleave', function () { hl.classList.remove('on'); hideTip(); });
      });
    });
    table(c, ['Failure', 'Sessions with it', 'Of sessions', 'Share', 'Times'], keys.map(function (k) { var t = x.totals[k]; return [x.keys[k], t.sessions, x.sessions, t.share === null ? '' : t.share + '%', t.count]; }));
  }

  function drawImproving(d) {
    var x = d.improving;
    var c = card('improving', 'Improving', x && x.available ? 'The room week by week: this week, the week before, and the first week recorded, since ' + x.since + '. A week is the last 7 days.' : 'The room week by week. It fills in as the room merges tickets.', true);
    if (!x || !x.available) return empty(c);
    var box = document.createElement('div');
    box.className = 'improving';
    box.innerHTML = x.measures.map(function (m) {
      var first = m.first === null ? 'no number' : m.first + m.unit;
      return '<div class="tile improve ' + esc(m.verdict) + '"><div class="k">' + esc(m.name) + '</div><div class="v">' + esc(m.arrow) + ' ' + esc(m.now === null ? 'none' : m.now + m.unit) + '</div><div class="d">' + esc(m.line) + '</div><div class="how">First week recorded: ' + esc(first) + '. ' + esc(m.note) + '</div></div>';
    }).join('');
    c.appendChild(box);
    if (x.labels.length) {
      var h = document.createElement('p');
      h.className = 'q';
      h.textContent = 'Fix-now findings per PR, and false alarms, by label: this week, and the week before.';
      c.appendChild(h);
      table(c, ['Label', 'Fix now per PR', 'Last week', 'False alarms', 'Last week'], x.labels.map(function (l) { return [l.label, l.fixNowPerPr === null ? '' : l.fixNowPerPr, l.lastFixNowPerPr === null ? '' : l.lastFixNowPerPr, l.falseAlarms, l.lastFalseAlarms]; }));
      var t = c.querySelector('table.data');
      t.hidden = false;
      c.querySelector('.tbl-btn').hidden = true;
    } else table(c, ['Measure', 'First week', 'Last week', 'This week'], x.measures.map(function (m) { return [m.name, m.first === null ? '' : m.first, m.last === null ? '' : m.last, m.now === null ? '' : m.now]; }));
  }

  function drawMoves(d) {
    var rows = d.moves || [];
    var unread = d.moves === null;
    var c = card('moves', 'Improvements and their outcomes', 'Each ticket that said which number it should move, and what happened 14 days after it merged. Not yet means the 14-day post has not been made.', true);
    if (unread) return empty(c, 'The room could not read the tickets, so the list is not shown.');
    if (!rows.length) return empty(c, 'No ticket has a Moves line yet.');
    var box = document.createElement('div');
    box.className = 'improving';
    box.innerHTML = rows.map(function (m) {
      var nums = m.outcome === 'kept' || m.outcome === 'no change' ? m.was + m.unit + ' before, ' + m.now + m.unit + ' after.' : '';
      return '<div class="tile improve ' + (m.outcome === 'kept' ? 'better' : '') + '"><div class="k">' + esc(m.ticket) + ' ' + esc(m.title) + '</div><div class="v">' + esc(m.outcome) + '</div><div class="d">Moves: ' + esc(m.measure) + '. ' + esc(nums) + '</div></div>';
    }).join('');
    c.appendChild(box);
    table(c, ['Ticket', 'Title', 'Moves', 'Outcome', 'Before', 'After'], rows.map(function (m) { return [m.ticket, m.title, m.measure, m.outcome, m.was === null ? '' : m.was, m.now === null ? '' : m.now]; }));
  }

  function drawDora(d) {
    var x = d.dora, c = card('dora', 'DORA: how fast and how safely changes reach the room', 'The four DORA measures for the range, from the record of each Update. Each tile says how its number is counted.', true);
    var NO = 'not enough data';
    var since = x.recordSince ? ' The record starts ' + x.recordSince.slice(0, 10) + '.' : '';
    var wait = x.enough ? '' : x.updatesKept + ' of ' + x.minUpdates + ' Updates in the record yet.' + since;
    var perDay = x.deployment.perDay;
    var worst = function (list, key) { return list.length ? 'Slowest: ' + list.map(function (i) { return esc(i[key]) + ' ' + minutesText(i.minutes); }).join(', ') : ''; };
    var f = x.changeFailure, kinds = f.kinds;
    var tilesList = [
      ['Deployment frequency', x.enough ? String(x.deployment.count) : NO, x.enough ? perDay + ' a day. ' : '', 'Counts the Updates that brought new code into the room in the range.'],
      ['Lead time for changes', x.enough ? (x.leadTime.count ? minutesText(x.leadTime.medianMinutes) : 'no PRs') : NO, x.enough ? worst(x.leadTime.slowest.map(function (i) { return { pr: 'PR ' + i.pr, minutes: i.minutes }; }), 'pr') + (x.leadTime.ticketToMerge.count ? ' Ticket to merge: median ' + minutesText(x.leadTime.ticketToMerge.medianMinutes) + '. ' + worst(x.leadTime.ticketToMerge.slowest, 'ticket') : '') : '', 'Median, for each PR merged in the range, from its first commit to the Update that brought it in.'],
      ['Change failure rate', x.enough ? (f.ratePercent === null ? 'none' : f.ratePercent + '%') : NO, x.enough ? f.failed + ' of ' + f.updates + ' Updates. Failures: ' + kinds.redMain + ' red main, ' + kinds.rollback + ' rollback, ' + kinds.revert + ' revert PR. ' : '', 'Share of the Updates in the range followed by a red main (CI on main fails), a rollback or a revert PR.'],
      ['Time to restore', x.enough ? (x.restore.count ? minutesText(x.restore.medianMinutes) : x.restore.open ? 'still red' : 'no failures') : NO, x.enough && x.restore.count ? 'Longest: ' + minutesText(x.restore.longestMinutes) + '. ' + (x.restore.open ? x.restore.open + ' not restored yet. ' : '') : '', 'Median, for each failure, until main is green again, the rollback is done or the revert merged.']
    ];
    var box = document.createElement('div');
    box.className = 'dora';
    box.innerHTML = tilesList.map(function (t) {
      return '<div class="tile"><div class="k">' + esc(t[0]) + '</div><div class="v">' + esc(t[1]) + '</div><div class="d">' + (x.enough ? '' : esc(wait)) + (t[2] ? t[2] : '') + '</div><div class="how">' + esc(t[3]) + '</div></div>';
    }).join('');
    c.appendChild(box);
    table(c, ['Measure', 'Value'], [
      ['Updates in the range', x.enough ? x.deployment.count : NO], ['Lead time, median minutes', x.enough ? (x.leadTime.medianMinutes === null ? '' : x.leadTime.medianMinutes) : NO],
      ['Ticket to merge, median minutes', x.leadTime.ticketToMerge.medianMinutes === null ? '' : x.leadTime.ticketToMerge.medianMinutes], ['Change failure rate, percent', x.enough && f.ratePercent !== null ? f.ratePercent : NO],
      ['Time to restore, median minutes', x.enough ? (x.restore.medianMinutes === null ? '' : x.restore.medianMinutes) : NO], ['Time to restore, longest minutes', x.enough ? (x.restore.longestMinutes === null ? '' : x.restore.longestMinutes) : NO]
    ]);
  }

  function drawMerged(d) {
    var c = card('merged', 'Merged per day', 'How much gets done, and how much needed you to merge it.');
    var days = d.merged.days;
    if (!sum(days.map(function (x) { return x.autopilot + x.person; }))) return empty(c);
    legend(c, ['By Autopilot', 'By you']);
    var labels = days.map(function (x) { return dayText(x.day); });
    stackedBars(c, labels, [{ name: 'By Autopilot', vals: days.map(function (x) { return x.autopilot; }) }, { name: 'By you', vals: days.map(function (x) { return x.person; }) }], String, { whole: true });
    table(c, ['Day', 'By Autopilot', 'By you'], days.map(function (x) { return [x.day, x.autopilot, x.person]; }));
  }
  function drawPerTicket(d) {
    var c = card('per-ticket', 'Time per ticket', 'From start to merge, split into where the time went. The dashed line is the median.', true);
    var tickets = d.perTicket.tickets, parts = Object.keys(d.perTicket.parts), names = parts.map(function (p) { return d.perTicket.parts[p]; });
    if (!tickets.length) return empty(c);
    legend(c, names);
    var hours = function (m) { return hoursText(m / 60); };
    var series = parts.map(function (p, k) { return { name: names[k], vals: tickets.map(function (t) { return t.parts[p]; }) }; });
    stackedBars(c, tickets.map(function (t) { return t.ticket || dayText(t.mergedAt); }), series, hours, { line: { name: 'median ' + minutesText(d.perTicket.medianMinutes), value: d.perTicket.medianMinutes || 0 } });
    table(c, ['Ticket'].concat(names, ['Total']), tickets.map(function (t) { return [t.ticket || t.mergedAt].concat(parts.map(function (p) { return hours(t.parts[p]); }), [hours(t.minutes)]); }));
  }
  function drawWhere(d) {
    var c = card('where', 'Where the time went', 'All merged tickets in the range, summed. Waiting is time no one worked on it.');
    var parts = Object.keys(d.where.parts), rows = parts.map(function (p, k) { return { k: d.where.parts[p], v: d.where.minutes[p], c: SERIES[k], unit: 'Time' }; });
    if (!sum(rows.map(function (r) { return r.v; }))) return empty(c);
    rows.sort(function (a, b) { return b.v - a.v; });
    var fmt = function (m) { return hoursText(m / 60); };
    hBars(c, rows, fmt);
    table(c, ['Part', 'Time'], rows.map(function (r) { return [r.k, fmt(r.v)]; }));
  }
  function drawOutcomes(d) {
    var c = card('outcomes', 'Outcomes', 'How each ticket Autopilot started ended. The top reasons are under each.');
    var counts = d.outcomes.counts, order = [['success', 'Success', SERIES[2]], ['manual', 'Manual', SERIES[3]], ['blocked', 'Blocked', SERIES[1]], ['flawed', 'Flawed', SERIES[4]], ['open', 'Still open', SERIES[5]]];
    if (!sum(order.map(function (o) { return counts[o[0]]; }))) return empty(c);
    var rows = order.map(function (o) {
      var why = d.outcomes.reasons[o[0]] || [];
      return { k: o[1], v: counts[o[0]], c: o[2], unit: 'Tickets', extra: why.map(function (r) { return { k: r.label, v: String(r.count) }; }) };
    });
    hBars(c, rows, String);
    var list = document.createElement('ul');
    list.className = 'reasons';
    list.innerHTML = rows.filter(function (r) { return r.extra.length; }).map(function (r) {
      return '<li><b>' + esc(r.k) + '</b>: ' + r.extra.map(function (x) { return esc(x.k) + ' (' + esc(x.v) + ')'; }).join(', ') + '</li>';
    }).join('');
    c.appendChild(list);
    table(c, ['Outcome', 'Tickets', 'Top reasons'], rows.map(function (r) { return [r.k, r.v, r.extra.map(function (x) { return x.k + ' (' + x.v + ')'; }).join(', ')]; }));
  }
  function drawStalls(d) {
    var c = card('stalls', 'Stalls by kind', 'Hours lost to each kind of stall: those the room detected, and the jams you fixed by hand. The top bar is the bug to fix next.');
    var kinds = d.stalls.kinds;
    if (!kinds.length) return empty(c);
    legend(c, ['Detected by the room', 'Fixed by hand'], [SERIES[1], SERIES[3]]);
    var both = function (k, side) { return side.count + ' (' + hoursText(side.hours) + ')'; };
    var rows = kinds.map(function (k) {
      return { k: k.label, v: k.detected.hours, c: SERIES[1], v2: k.hand.hours, c2: SERIES[3], tip: [{ k: 'Detected', v: both(k, k.detected), c: SERIES[1] }, { k: 'Fixed by hand', v: both(k, k.hand), c: SERIES[3] }] };
    });
    hBars(c, rows, hoursText);
    table(c, ['Stall', 'Detected', 'Detected hours', 'By hand', 'By hand hours'], kinds.map(function (k) { return [k.label, k.detected.count, hoursText(k.detected.hours), k.hand.count, hoursText(k.hand.hours)]; }));
  }
  function drawWaits(d) {
    var c = card('waits', 'Waits on you', 'How often the room waited for you, and why. The tooltip adds how long.');
    var days = d.waits.days, reasons = Object.keys(d.waits.reasons), names = reasons.map(function (r) { return d.waits.reasons[r]; });
    if (!sum(days.map(function (x) { return x.count; }))) return empty(c);
    legend(c, names);
    var series = reasons.map(function (r, k) { return { name: names[k], vals: days.map(function (x) { return x[r]; }) }; });
    stackedBars(c, days.map(function (x) { return dayText(x.day); }), series, String, { whole: true, extra: function (i) { return [{ k: 'Waited', v: hoursText(days[i].minutes / 60) }]; } });
    table(c, ['Day'].concat(names, ['Waited']), days.map(function (x) { return [x.day].concat(reasons.map(function (r) { return x[r]; }), [hoursText(x.minutes / 60)]); }));
  }
  function drawRounds(d) {
    var c = card('rounds', 'Review rounds per PR', 'How many merged PRs took 1, 2, or 3 or more rounds.');
    var rows = d.rounds.prs.map(function (r) { return { k: r.rounds === '1' ? '1 round' : r.rounds === '2' ? '2 rounds' : '3 or more', v: r.count, unit: 'PRs' }; });
    if (!sum(rows.map(function (r) { return r.v; }))) return empty(c);
    hBars(c, rows, String);
    table(c, ['Rounds', 'PRs'], rows.map(function (r) { return [r.k, r.v]; }));
  }
  function drawDesks(d) {
    var c = card('desks', 'Desks over the day', 'What the desks were doing, from a sample every 5 minutes. Times are UTC.', true);
    var pts = d.desks.points, names = ['Working', 'Idle', 'Waiting on you', 'Stuck', 'Free'], keys = ['working', 'idle', 'waiting', 'stuck', 'free'];
    if (!pts.length) return empty(c);
    legend(c, names, [null, null, null, null, 'var(--free)']);
    var xs = pts.map(function (p) { return timeText(p.at); });
    var series = keys.map(function (k, i) { return { name: names[i], vals: pts.map(function (p) { return p[k]; }), color: k === 'free' ? 'var(--free)' : null }; });
    var max = Math.max.apply(null, pts.map(function (p) { return sum(keys.map(function (k) { return p[k]; })); }));
    stackedArea(c, xs, series, Math.max(1, Math.ceil(max)), function (v) { return (Math.round(v * 10) / 10) + ' desks'; });
    table(c, ['Time'].concat(names), pts.map(function (p, i) { return [xs[i]].concat(keys.map(function (k) { return p[k]; })); }));
  }
  function drawLoad(d) {
    var pts = d.load.points, xs = pts.map(function (p) { return timeText(p.at); });
    var cpu = card('cpu', 'Room CPU', 'CPU the room used, as a percent of one core. 100 is one full core.');
    if (!pts.length) empty(cpu, 'No data yet');
    else {
      var cmax = Math.max(100, Math.ceil(Math.max.apply(null, pts.map(function (p) { return p.cpu; })) / 100) * 100);
      lineChart(cpu, xs, pts.map(function (p) { return p.cpu; }), cmax, function (v) { return Math.round(v) + '%'; }, 'CPU', SERIES[0]);
      table(cpu, ['Time', 'CPU %'], pts.map(function (p, i) { return [xs[i], p.cpu]; }));
    }
    var lag = d.load.delay.points, lx = lag.map(function (p) { return timeText(p.at); });
    var delay = card('delay', 'Relay delay', 'How late the relay\'s own work runs, the 99th percentile of each 5 minutes in milliseconds. Under 50 is quiet. The room feels slow when it is high.');
    if (!lag.length) empty(delay, 'No data yet');
    else {
      var dmax = Math.max(100, Math.ceil(Math.max.apply(null, lag.map(function (p) { return p.delayMs; })) / 100) * 100);
      lineChart(delay, lx, lag.map(function (p) { return p.delayMs; }), dmax, function (v) { return Math.round(v) + ' ms'; }, 'Delay', SERIES[1]);
      table(delay, ['Time', 'Delay ms'], lag.map(function (p, i) { return [lx[i], p.delayMs]; }));
    }
    var mem = card('memory', 'Room memory', 'Memory programs hold, the line, with the file cache the system frees when programs need room shaded above it, against the most the room may use. A red mark is a program the system killed for lack of memory.');
    if (!pts.length) empty(mem, 'No data yet');
    else {
      var mmax = Math.max.apply(null, pts.map(function (p) { return Math.max(p.memoryMb, p.limitMb); }));
      var gb = function (v) { return v >= 1024 ? (Math.round(v / 102.4) / 10) + ' GB' : Math.round(v) + ' MB'; };
      var mainOf = function (p) { return p.programMb === null ? p.memoryMb : p.programMb; };
      legend(mem, ['Program memory', 'File cache', 'Limit', 'Killed'], [SERIES[2], 'color-mix(in srgb, ' + SERIES[2] + ' 25%, transparent)', 'var(--pane-strong)', '#d33']);
      memoryChart(mem, xs, pts, mmax, gb, mainOf);
      table(mem, ['Time', 'Program MB', 'Cache MB', 'Total MB', 'Limit MB', 'Killed'], pts.map(function (p, i) { return [xs[i], p.programMb === null ? 'n/a' : p.programMb, p.cacheMb === null ? 'n/a' : p.cacheMb, p.memoryMb, p.limitMb, p.killed ? 'yes' : '']; }));
    }
  }
  function drawFindings(d) {
    var f = d.findings, c = card('findings', 'Review findings by label', f.total ? f.total + ' findings. ' + (f.fixNowShare === null ? '' : f.fixNowShare + '% are fix now.') : 'What reviewers found, by label, with the share to fix now and the false alarms.', true);
    if (!f.total) return empty(c);
    var shown = f.labels.filter(function (l) { return l.count; }).sort(function (a, b) { return b.count - a.count; });
    var names = shown.slice(0, 5).map(function (l) { return l.label; });
    var series = names.map(function (n) { return { name: n, vals: f.days.map(function (x) { return x.counts[n] || 0; }) }; });
    series.push({ name: 'rest', vals: f.days.map(function (x) { return Object.keys(x.counts).filter(function (k) { return names.indexOf(k) < 0; }).reduce(function (a, k) { return a + x.counts[k]; }, 0); }) });
    legend(c, series.map(function (x) { return x.name; }));
    stackedBars(c, f.days.map(function (x) { return dayText(x.day); }), series, String, { whole: true });
    table(c, ['Label', 'Findings', 'Fix now', 'False alarms', 'Fixed'], f.labels.map(function (l) { return [l.label, l.count, l.fixNow, l.falseAlarms, l.fixed]; }));
    table(c, ['File', 'Findings'], f.files.map(function (x) { return [x.file, x.count]; }));
  }
  function drawRefused(d) {
    var r = d.refused, c = card('refused', 'Tickets the relay refused', r.total ? r.total + ' tickets refused. Each one is a finding a session could not file.' : 'Tickets a session could not file because Triage was full or one PR already had its share.', true);
    if (!r.total) return empty(c, 'None refused in this range.');
    var keys = Object.keys(r.limits), names = keys.map(function (k) { return r.limits[k]; });
    legend(c, names);
    stackedBars(c, r.days.map(function (x) { return dayText(x.day); }), keys.map(function (k, i) { return { name: names[i], vals: r.days.map(function (x) { return x[k]; }) }; }), String, { whole: true });
    table(c, ['Limit', 'Refused'], keys.map(function (k) { return [r.limits[k], r.counts[k]]; }));
  }
  function drawLeftovers(d) {
    var l = d.leftovers, c = card('leftovers', 'Processes left in done tasks', l.total ? l.total + ' processes stopped in ' + l.stops + ' stops. Each one was left running in the checkout of a task that was done, and held memory.' : 'Processes a test run left running in the checkout of a done task. The relay stops them when a task is done and every 10 minutes.', true);
    if (!l.total) return empty(c, 'None stopped in this range.');
    stackedBars(c, l.days.map(function (x) { return dayText(x.day); }), [{ name: 'Stopped', vals: l.days.map(function (x) { return x.count; }) }], String, { whole: true });
    table(c, ['Day', 'Stopped'], l.days.map(function (x) { return [x.day, x.count]; }));
  }
  function drawPm(d) {
    var c = card('pm', 'PM', 'Tickets the PM checked, and the hours of building its holds, closes and merges saved.', true);
    if (!d.pm.available) return empty(c, 'No data yet. This fills in once the PM keeps its verdicts.');
    var days = d.pm.days, names = ['Held', 'Closed', 'Merged', 'Moved'], keys = ['held', 'closed', 'merged', 'moved'];
    legend(c, names);
    var series = keys.map(function (k, i) { return { name: names[i], vals: days.map(function (x) { return x[k]; }) }; });
    stackedBars(c, days.map(function (x) { return dayText(x.day); }), series, String, { whole: true, extra: function (i) { return [{ k: 'Checked', v: String(days[i].checked) }, { k: 'Saved', v: hoursText(days[i].hoursSaved) }]; } });
    table(c, ['Day', 'Checked'].concat(names, ['Hours saved']), days.map(function (x) { return [x.day, x.checked].concat(keys.map(function (k) { return x[k]; }), [x.hoursSaved]); }));
  }

  function drawLead(d) {
    var c = card('lead', 'The Lead', 'How fast the Lead acts on stuck work, what it fixed itself, and what it passed to you or never acted on.', true);
    var l = d.lead;
    if (!l.available) return empty(c, 'No data yet. This fills in once the Lead writes the jam log, with Let the Lead unstick the board on.');
    var list = document.createElement('ul');
    list.className = 'reasons';
    var kinds = function (x) { return x.kinds.length ? ' (' + x.kinds.map(function (k) { return esc(k.label) + ' ' + esc(k.count); }).join(', ') + ')' : ''; };
    list.innerHTML = '<li><b>Time to act</b>: ' + (l.timeToAct.count ? 'median ' + minutesText(l.timeToAct.medianMinutes) + ' over ' + l.timeToAct.count + ' jams. Slowest: ' + l.timeToAct.slowest.map(function (x) { return esc(x.pr || x.ticket || x.kind) + ' ' + minutesText(x.minutes); }).join(', ') : 'none yet') + '</li>' +
      '<li><b>Fixed by the Lead</b>: ' + l.fixed.total + kinds(l.fixed) + '</li>' +
      '<li><b>Passed to you</b>: ' + l.passed.total + kinds(l.passed) + '</li>' +
      '<li><b>Seen and never acted on</b>: ' + l.neverActed.total + kinds(l.neverActed) + '</li>' +
      '<li><b>Shared failure channels</b>: ' + l.failures.channels + ', blocking ' + l.failures.prsBlocked + ' PRs' + (l.failures.medianHours === null ? '' : ', median ' + hoursText(l.failures.medianHours) + ' to the fix') + '</li>';
    c.appendChild(list);
    table(c, ['Measure', 'Count'], [['Fixed by the Lead', l.fixed.total], ['Passed to you', l.passed.total], ['Seen and never acted on', l.neverActed.total], ['Median minutes to act', l.timeToAct.medianMinutes === null ? '' : l.timeToAct.medianMinutes], ['Shared failure channels', l.failures.channels], ['PRs they blocked', l.failures.prsBlocked]]);
  }

  function draw() {
    grid.innerHTML = '';
    hideTip();
    if (!data) return;
    drawTiles(data);
    [drawImproving, drawMoves, drawWakes, drawTraces, drawDora, drawMerged, drawPerTicket, drawWhere, drawOutcomes, drawStalls, drawWaits, drawRounds, drawFindings, drawRefused, drawLeftovers, drawDesks, drawLoad, drawLead, drawPm].forEach(function (f) { f(data); });
    document.body.dataset.drawn = range;
  }

  function problem(text) { status.textContent = text || ''; status.hidden = !text; }
  var base = location.origin + '/channels/' + encodeURIComponent(channel || '') + '/metrics';
  function url(format) { return base + '?range=' + range + (format ? '&format=' + format : ''); }
  function load() {
    document.querySelectorAll('[data-range]').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.range === range)); });
    delete document.body.dataset.drawn;
    fetch(url()).then(function (r) { return r.json(); }).catch(function () { return { ok: false, message: 'The relay did not answer.' }; }).then(function (r) {
      if (!r.ok) { data = null; grid.innerHTML = ''; tiles.innerHTML = ''; problem(r.message || 'The relay did not answer.'); return; }
      problem('');
      data = r;
      draw();
    });
  }
  function download(format) {
    problem('');
    fetch(url(format)).then(function (r) {
      if (!r.ok) return r.json().catch(function () { return {}; }).then(function (e) { throw new Error(e.message || 'The relay refused the download (' + r.status + ').'); });
      return r.blob();
    }).then(function (blob) {
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'building58-metrics-' + range + '.' + format;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(a.href);
    }).catch(function (e) { problem(e.message === 'Failed to fetch' ? 'The relay did not answer.' : e.message); });
  }

  document.querySelectorAll('[data-range]').forEach(function (b) { b.addEventListener('click', function () { range = b.dataset.range; load(); }); });
  $('download-csv').addEventListener('click', function () { download('csv'); });
  $('download-json').addEventListener('click', function () { download('json'); });
  var back = $('back');
  if (channel) back.href = 'index.html?channel=' + encodeURIComponent(channel);
  var width = window.innerWidth, queued = false;
  window.addEventListener('resize', function () {
    if (queued || window.innerWidth === width) return;
    queued = true;
    requestAnimationFrame(function () { queued = false; width = window.innerWidth; draw(); });
  });
  if (!channel) {
    problem('This page needs the channel of your room in its address. Open it with the Metrics link on the room page.');
    document.querySelectorAll('.controls .btn, .controls button').forEach(function (b) { if (!b.hasAttribute('data-page-theme')) b.disabled = true; });
  } else load();
})();
