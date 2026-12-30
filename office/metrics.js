// The Metrics page (office/metrics.html): asks GET /metrics of the relay for 1, 7 or 30 days and draws each
// chart as plain SVG, with its own legend, a Table of the same numbers, and a number on hover. A chart with
// no data says "No data yet". Until the first answer comes, the page says Loading (shared/loading.js); when the first
// answer is a failure, #status says so, with what to do.
// The page has two looks, kept by office/metrics-look.js as data-look on <html>. Plain is every card in one
// grid. Lobby (the start) draws the same cards, with the same ids, questions, tooltips and Table buttons, in
// the building of office/metrics-dials.js: a board of flip letters, 8 dials, the review rounds as an
// elevator panel and the outcomes as a directory, and the other cards on floors 1 to 4, Health and the Plant room.
// The Tokens floor's cards (tokens per merged ticket, tokens by role, cache hit rate by role as a dial in Lobby
// and as bars in Plain, cache writes, tokens by role and day, biggest sessions, tokens with no ticket) are in
// both looks, each with a Good looks like line. Two cards above them show dollars per merged PR, by role and by day
// (usd-roles, usd-day). Every token card counts a session's subagent transcripts under the session. The dollar cards are each labeled "estimated at API prices": a plan with a flat fee is not a bill. A figure of a model not in the
// price table is marked as a guess, and a session with no model reads "unpriced", never $0 (shared/prices.js, 1354).
// The Jams that came back card (came-back) lists the jams the jam log flagged cameBack in the chosen range, read with GET /jams, with the kind, the ticket or PR and the time.
// Each card, dial and tile carries data-info-id, and when office/metrics-info.js has a text for that key it also has an
// info icon: a button that opens one shared panel (role dialog, aria-describedby from the button) with what the
// number measures, how it is counted, a good value and what to do. A click on the icon, or Enter or Space on it, opens
// the panel. Escape, a second click, a click outside, a scroll or a redraw closes it, and Escape puts focus back on the icon.
(function () {
  'use strict';
  var chartWidth = new WeakMap();
  var params = new URLSearchParams(location.search);
  var channel = params.get('channel');
  var NS = 'http://www.w3.org/2000/svg';
  var SERIES = ['--s1', '--s2', '--s3', '--s4', '--s5', '--s6'].map(function (v) { return 'var(' + v + ')'; });
  var $ = function (id) { return document.getElementById(id); };
  var grid = $('grid'), tiles = $('tiles'), lobby = $('lobby'), tip = $('tip'), status = $('status');
  var range = '7d', data = null, cap = null, into = grid;
  var Dials = window.MetricsDials;
  var Info = window.MetricsInfo;
  var lobbyOn = function () { return document.documentElement.getAttribute('data-look') !== 'plain'; };

  function el(tag, attrs, parent) {
    var e = document.createElementNS(NS, tag);
    for (var k in attrs) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  var hoursText = Dials.hoursText;
  var minutesText = Dials.minutesText;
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

  function infoButton(key, title) {
    if (!Info.filled(Info.get(key))) return '';
    return '<button class="info-btn" type="button" data-info="' + esc(key) + '" data-title="' + esc(title) + '" aria-label="' + esc('What ' + title + ' measures, how it is counted and what to do') + '" aria-haspopup="dialog" aria-expanded="false">i</button>';
  }
  var openInfo = null, panel = null;
  function closeInfo(back) {
    if (!openInfo) return;
    var b = openInfo;
    openInfo = null;
    panel.hidden = true;
    b.setAttribute('aria-expanded', 'false');
    b.removeAttribute('aria-describedby');
    if (back) b.focus();
  }
  function showInfo(b) {
    if (!panel) {
      panel = document.createElement('div');
      panel.id = 'info-panel';
      panel.className = 'info-panel';
      panel.setAttribute('role', 'dialog');
      panel.tabIndex = -1;
      document.body.appendChild(panel);
    }
    var title = b.dataset.title;
    panel.setAttribute('aria-label', title);
    panel.innerHTML = '<h3>' + esc(title) + '</h3>' + Info.panel(b.dataset.info, esc);
    panel.hidden = false;
    var r = b.getBoundingClientRect(), w = Math.min(340, innerWidth - 16);
    panel.style.width = w + 'px';
    panel.style.left = Math.max(8, Math.min(r.right - w, innerWidth - w - 8)) + 'px';
    var below = r.bottom + 6, room = innerHeight - below - 8;
    panel.style.maxHeight = Math.max(160, room) + 'px';
    panel.style.top = (room >= 160 ? below : Math.max(8, r.top - 6 - Math.min(panel.scrollHeight, r.top - 14))) + 'px';
    openInfo = b;
    b.setAttribute('aria-expanded', 'true');
    b.setAttribute('aria-describedby', 'info-panel');
    panel.focus();
  }
  document.addEventListener('click', function (e) {
    var b = e.target instanceof Element && e.target.closest('.info-btn');
    if (b) { var same = openInfo === b; closeInfo(false); if (!same) showInfo(b); else b.focus(); return; }
    if (openInfo && !(e.target instanceof Element && e.target.closest('#info-panel'))) closeInfo(false);
  });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && openInfo) { e.preventDefault(); closeInfo(true); } });
  window.addEventListener('scroll', function (e) { if (!(panel && e.target === panel)) closeInfo(false); }, true);

  function card(id, title, question, wide) {
    var c = document.createElement('section');
    c.className = 'card' + (wide ? ' wide' : '');
    c.id = 'chart-' + id;
    c.dataset.chart = id;
    c.dataset.infoId = 'card:' + id;
    c.innerHTML = '<header><div><h2>' + esc(title) + '</h2><p class="q">' + esc(question) + '</p></div><span class="head-tools">' + infoButton('card:' + id, title) + '<button class="tbl-btn" type="button" hidden>Table</button></span></header>';
    into.appendChild(c);
    chartWidth.set(c, Math.max(260, Math.round(c.clientWidth - 28)));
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
      c.querySelectorAll('svg, .legend, .dora, .lobby-body, .facts').forEach(function (x) { x.style.display = t.hidden ? '' : 'none'; });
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
    var o = options || {}, W = chartWidth.get(c), H = 200, L = 38, B = 22, T = 8, n = labels.length;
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
    var W = chartWidth.get(c), narrow = W < 460, pair = rows.some(function (r) { return r.v2 !== undefined; });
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
    var W = chartWidth.get(c), H = 190, L = 38, B = 22, T = 8, n = xs.length;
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
      cross.setAttribute('x1', String(x(i))); cross.setAttribute('x2', String(x(i))); cross.setAttribute('opacity', '0.6');
      showTip(ev, xs[i], series.map(function (s, k) { return { k: s.name, v: fmt(s.vals[i]), c: s.color || SERIES[k] }; }).reverse());
    });
    hit.addEventListener('pointerleave', function () { cross.setAttribute('opacity', '0'); hideTip(); });
  }
  function lineChart(c, xs, vals, max, fmt, name, color, target) {
    var W = chartWidth.get(c), H = 150, L = 44, B = 22, T = 8, n = xs.length;
    var svg = el('svg', { viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': c.querySelector('h2').textContent }, c);
    var x = function (i) { return n === 1 ? L + (W - L) / 2 : L + (W - L) * i / (n - 1); };
    var y = axis(svg, W, H, L, B, T, max, 2, fmt);
    if (typeof target === 'number') {
      el('line', { x1: L, x2: W, y1: y(target), y2: y(target), stroke: '#d33', 'stroke-width': 1.5, 'stroke-dasharray': '5 3', class: 'target' }, svg);
      el('text', { x: W - 4, y: y(target) - 4, 'text-anchor': 'end', class: 'target-label' }, svg).textContent = 'target ' + fmt(target);
    }
    el('polyline', { points: vals.map(function (v, i) { return x(i) + ',' + y(v); }).join(' '), fill: 'none', stroke: color, 'stroke-width': 2, 'stroke-linejoin': 'round', class: 'mark', 'data-series': name }, svg);
    var every = Math.ceil(n / Math.max(3, Math.floor((W - L) / 70)));
    xs.forEach(function (lab, i) { if (i % every === 0) el('text', { x: x(i), y: H - 6, 'text-anchor': 'middle' }, svg).textContent = lab; });
    var cross = el('line', { y1: T, y2: H - B, stroke: 'var(--pane-strong)', 'stroke-width': 1, opacity: 0 }, svg);
    var dot = el('circle', { r: 4, fill: color, stroke: 'var(--pane)', 'stroke-width': 2, opacity: 0 }, svg);
    var hit = el('rect', { x: L, y: T, width: W - L, height: H - B - T, class: 'hit' }, svg);
    hit.addEventListener('pointermove', function (ev) {
      var i = areaIndex(svg, ev, W, L, n);
      cross.setAttribute('x1', String(x(i))); cross.setAttribute('x2', String(x(i))); cross.setAttribute('opacity', '0.6');
      dot.setAttribute('cx', String(x(i))); dot.setAttribute('cy', String(y(vals[i]))); dot.setAttribute('opacity', '1');
      showTip(ev, xs[i], [{ k: name, v: fmt(vals[i]), c: color }]);
    });
    hit.addEventListener('pointerleave', function () { cross.setAttribute('opacity', '0'); dot.setAttribute('opacity', '0'); hideTip(); });
  }

  var LOW_LOAD = '#e8890c';
  function lowLoadMarks(pts, marks) {
    var out = [];
    (marks || []).forEach(function (m) {
      var i = -1;
      pts.forEach(function (p, k) { if (Date.parse(p.at) <= m.at) i = k; });
      if (i >= 0 && Date.parse(pts[pts.length - 1].at) + 10 * 60 * 1000 >= m.at) out.push({ i: i, on: m.on });
    });
    return out;
  }
  function memoryChart(c, xs, pts, max, fmt, mainOf, marks) {
    var W = chartWidth.get(c), H = 150, L = 44, B = 22, T = 8, n = xs.length;
    var svg = el('svg', { viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': c.querySelector('h2').textContent }, c);
    var x = function (i) { return n === 1 ? L + (W - L) / 2 : L + (W - L) * i / (n - 1); };
    var y = axis(svg, W, H, L, B, T, max, 2, fmt);
    var base = pts.map(function (p, i) { return x(i) + ',' + y(mainOf(p)); });
    el('polyline', { points: pts.map(function (p, i) { return x(i) + ',' + y(p.limitMb); }).join(' '), fill: 'none', stroke: 'var(--pane-strong)', 'stroke-width': 1, 'stroke-dasharray': '4 3' }, svg);
    el('polyline', { points: base.join(' '), fill: 'none', stroke: SERIES[2], 'stroke-width': 2, 'stroke-linejoin': 'round', class: 'mark', 'data-series': 'Program memory' }, svg);
    pts.forEach(function (p, i) { if (p.killed) el('circle', { cx: x(i), cy: y(mainOf(p)), r: 5, fill: '#d33', class: 'kill' }, svg); });
    var lowAt = lowLoadMarks(pts, marks);
    lowAt.forEach(function (m) { el('line', { x1: x(m.i), x2: x(m.i), y1: T, y2: H - B, stroke: LOW_LOAD, 'stroke-width': 2, 'stroke-dasharray': m.on ? '' : '3 3', class: 'low-load-mark', 'data-on': String(m.on) }, svg); });
    var every = Math.ceil(n / Math.max(3, Math.floor((W - L) / 70)));
    xs.forEach(function (lab, i) { if (i % every === 0) el('text', { x: x(i), y: H - 6, 'text-anchor': 'middle' }, svg).textContent = lab; });
    var cross = el('line', { y1: T, y2: H - B, stroke: 'var(--pane-strong)', 'stroke-width': 1, opacity: 0 }, svg);
    var hit = el('rect', { x: L, y: T, width: W - L, height: H - B - T, class: 'hit' }, svg);
    hit.addEventListener('pointermove', function (ev) {
      var i = areaIndex(svg, ev, W, L, n), p = pts[i];
      cross.setAttribute('x1', String(x(i))); cross.setAttribute('x2', String(x(i))); cross.setAttribute('opacity', '0.6');
      var rows = [{ k: p.programMb === null ? 'Total (no split kept)' : 'Program memory', v: fmt(mainOf(p)), c: SERIES[2] }];
      rows.push({ k: 'Limit', v: fmt(p.limitMb), c: 'var(--pane-strong)' });
      if (p.killed) rows.push({ k: 'Killed', v: 'a program', c: '#d33' });
      lowAt.filter(function (m) { return m.i === i; }).forEach(function (m) { rows.push({ k: 'Low-load mode', v: m.on ? 'turned on' : 'turned off', c: LOW_LOAD }); });
      showTip(ev, xs[i], rows);
    });
    hit.addEventListener('pointerleave', function () { cross.setAttribute('opacity', '0'); hideTip(); });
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

  function startRoles(k, key) {
    var out = Object.keys(k).filter(function (r) { return k[r].sessions; }).map(function (r) { return r + ' ' + k[r][key] + ' of ' + k[r].sessions; });
    return out.length ? out.join(', ') + ' sessions' : 'no sessions seen';
  }

  function startSteps(k) {
    var parts = Object.keys(k).filter(function (r) { return k[r].sessions; }).map(function (r) {
      return r + ': ' + k[r].skills.map(function (s) { return s.skill.split(':').pop() + (s.step ? ' (' + s.step.toLowerCase() + ')' : '') + ' typed ' + s.started + ', ran ' + s.ran; }).join('; ');
    });
    return parts.length ? parts.join(' | ') : 'no sessions seen';
  }

  function sumOf(k, key) { return Object.keys(k).reduce(function (a, r) { return a + k[r][key]; }, 0); }

  function verifyOwedText(v) {
    if (!v || !v.sessions) return 'no Dev sessions seen';
    return v.ran + ' of ' + v.owed + ' Dev sessions that changed office/ or relay/ ran verify, of ' + v.sessions + ' Dev sessions';
  }

  var BOARD = ['Merged', 'Median time per ticket', 'Quiet minutes', 'Jams fixed by hand'];
  var SKILLS = ['Skills used', 'Skills typed in', 'Skills a session ran itself', 'Skills by step', 'Skills used by name', 'Verify when owed', 'PRs with no self-review', 'Dev brief size'];
  function selfReviewText(s) { return s.without + ' of ' + s.prs + ' Dev sessions that opened a PR never reviewed. Before the PR ' + (s.before || 0) + ', after the relay asked ' + (s.after || 0) + ', never ' + s.without; }
  function briefBytes(n) { return n >= 1024 ? (Math.round(n / 102.4) / 10) + ' KB' : Math.round(n) + ' bytes'; }
  function briefText(b) { return b.count ? 'median of ' + b.count + (b.count === 1 ? ' brief' : ' briefs') + ', largest ' + briefBytes(b.largestBytes) + (b.largestTicket ? ' (ticket ' + b.largestTicket + ')' : '') : 'no Dev brief delivered in the range'; }
  function tileList(d) {
    var n = d.numbers;
    return [
      ['Merged', String(n.merged), 'in ' + d.days + (d.days === 1 ? ' day' : ' days')],
      ['Median time per ticket', minutesText(n.medianMinutes), 'start to merge'],
      ['Waiting on you', hoursText(n.waitingOnYouHours), 'all waits in the range'],
      ['Stalled', hoursText(n.stalledHours), 'detected by the room'],
      ['Quiet minutes', String(n.quietMinutes), 'work was available, target 0'],
      ['Jams fixed by hand', String(n.jamsFixedByHand), 'in the jam log, target 0'],
      ['Clean first try', n.noHelpShare === null ? 'none yet' : Math.round(n.noHelpShare) + '%', 'merged by Autopilot, no review sent it back, never blocked'],
      ['Merged with no person', n.noPersonShare === null ? 'none yet' : Math.round(n.noPersonShare) + '%', 'merged by Autopilot, no hand-over, no jam fixed by hand'],
      ['Skills used', String(d.skills.calls), skillRoles(d.skills)],
      ['Skills typed in', sumOf(d.skills.starts, 'started') + ' of ' + sumOf(d.skills.starts, 'sessions'), startRoles(d.skills.starts, 'started')],
      ['Skills a session ran itself', sumOf(d.skills.starts, 'ran') + ' of ' + sumOf(d.skills.starts, 'sessions'), startRoles(d.skills.starts, 'ran')],
      ['Skills by step', String(sumOf(d.skills.starts, 'started') + sumOf(d.skills.starts, 'ran')), startSteps(d.skills.starts)],
      ['Skills used by name', String(d.skills.calls), skillNames(d.skills)],
      ['Verify when owed', d.skills.verifyOwed && d.skills.verifyOwed.owed ? Math.round(100 * d.skills.verifyOwed.ran / d.skills.verifyOwed.owed) + '%' : 'none yet', verifyOwedText(d.skills.verifyOwed)],
      ['PRs with no self-review', d.skills.selfReview.share === null ? 'none yet' : Math.round(d.skills.selfReview.share) + '%', selfReviewText(d.skills.selfReview)],
      ['Dev brief size', d.briefs.count ? briefBytes(d.briefs.medianBytes) : 'none yet', briefText(d.briefs)]
    ];
  }
  function tilesHtml(list) { return list.map(function (t) { return '<div class="tile" data-info-id="tile:' + esc(t[0]) + '">' + infoButton('tile:' + t[0], t[0]) + '<div class="k">' + esc(t[0]) + '</div><div class="v">' + esc(t[1]) + '</div><div class="d">' + esc(t[2]) + '</div></div>'; }).join(''); }
  function drawTiles(d) { tiles.innerHTML = tilesHtml(tileList(d)); }

  function drawWakes(d) {
    var x = d.wakes, c = card('wakes', 'What wakes the Lead and the PM', 'Each step re-reads the whole conversation from the cache, so a prompt costs as much as the context is big. Steps are grouped under the prompt that started their turn.', true);
    var rows = [], sessions = [];
    ['lead', 'pm'].forEach(function (r) {
      x.roles[r].groups.forEach(function (g) { rows.push([r, g.group + (g.kind ? ' (' + g.kind + ')' : ''), g.turns, g.steps, g.cacheRead, g.cacheWrite, g.output]); });
      x.roles[r].sessions.forEach(function (s) { sessions.push([r, s.at.slice(0, 16).replace('T', ' '), s.steps, s.medianContext, s.maxContext, s.compactions]); });
    });
    if (!rows.length) return empty(c, 'No data yet. A Lead or PM session shows here once the relay has read it.');
    var box = document.createElement('div');
    box.innerHTML = '<table class="data">' + '<tr>' + ['Role', 'Woken by', 'Turns', 'Steps', 'Cache read', 'Cache write', 'Output'].map(function (h) { return '<th>' + esc(h) + '</th>'; }).join('') + '</tr>' + rows.map(function (r) { return '<tr>' + r.map(function (v) { return '<td>' + esc(typeof v === 'number' ? v.toLocaleString() : v) + '</td>'; }).join('') + '</tr>'; }).join('') + '</table>' +
      '<p class="q">Per session: the median and largest context of a step, and compactions.</p><table class="data">' + '<tr>' + ['Role', 'Started', 'Steps', 'Median context', 'Largest context', 'Compactions'].map(function (h) { return '<th>' + esc(h) + '</th>'; }).join('') + '</tr>' + sessions.map(function (r) { return '<tr>' + r.map(function (v) { return '<td>' + esc(typeof v === 'number' ? v.toLocaleString() : v) + '</td>'; }).join('') + '</tr>'; }).join('') + '</table>';
    c.appendChild(box);
  }

  function drawTraces(d) {
    var x = d.traces, c = card('traces', 'Dev failure modes, share of sessions per day', 'Each row is the share of that day\'s Dev sessions that had the failure at least once, counted from the transcripts. A fix shows as a drop.', true);
    if (!x.sessions) return empty(c, 'No data yet. A Dev session shows here once the relay has read its transcript.');
    var keys = Object.keys(x.keys), n = x.days.length, W = chartWidth.get(c), L = Math.min(250, Math.round(W * 0.4)), RH = 34, H = keys.length * RH + 4;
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

  function targetHtml(m) {
    if (!m.target) return '';
    var state = m.target.met === null ? 'no number yet' : m.target.met ? 'met' : 'not met';
    return '<div class="d">' + esc(m.target.text) + ' ' + esc(state) + '. ' + esc(m.target.moves) + '</div>';
  }

  function drawImproving(d) {
    var x = d.improving;
    var c = card('improving', 'Improving', x && x.available ? 'The room week by week: this week, the week before, and the first week recorded, since ' + x.since + '. A week is the last 7 days.' : 'The room week by week. It fills in as the room merges tickets.', true);
    if (!x || !x.available) return empty(c);
    var box = document.createElement('div');
    box.className = 'improving';
    box.innerHTML = x.measures.map(function (m) {
      var first = m.first === null ? 'no number' : m.first + m.unit;
      var firstLine = m.first === null && m.firstRaw ? 'First week recorded: not enough to compare (' + m.firstRaw + ').' : 'First week recorded: ' + first + '.';
      var raw = m.raw ? '<div class="d">Count: ' + esc(m.raw) + '. Not judged.</div>' : '';
      return '<div class="tile improve ' + esc(m.verdict) + '"><div class="k">' + esc(m.name) + '</div><div class="v">' + esc(m.arrow) + ' ' + esc(m.now === null ? 'none' : m.now + m.unit) + '</div><div class="d">' + esc(m.line) + '</div>' + raw + targetHtml(m) + '<div class="how">' + esc(firstLine) + (m.note ? ' ' + esc(m.note) : '') + '</div></div>';
    }).join('');
    c.appendChild(box);
    if (x.labels.length) {
      var h = document.createElement('p');
      h.className = 'q';
      h.textContent = 'Fix-now findings per PR, false alarms, and fix-now findings the self-review missed, by label: this week, and the week before.';
      c.appendChild(h);
      table(c, ['Label', 'Fix now per PR', 'Last week', 'False alarms', 'Last week', 'Missed by self-review', 'Last week'], x.labels.map(function (l) { return [l.label, l.fixNowPerPr === null ? '' : l.fixNowPerPr, l.lastFixNowPerPr === null ? '' : l.lastFixNowPerPr, l.falseAlarms, l.lastFalseAlarms, l.missedBySelfReview, l.lastMissedBySelfReview]; }));
      var t = c.querySelector('table.data');
      t.hidden = false;
      c.querySelector('.tbl-btn').hidden = true;
    } else table(c, ['Measure', 'First week', 'Last week', 'This week'], x.measures.map(function (m) { return [m.name, m.first === null ? '' : m.first, m.last === null ? '' : m.last, m.now === null ? '' : m.now]; }));
  }

  function drawMoves(d) {
    var rows = d.moves || [];
    var unread = d.moves === null;
    var c = card('moves', 'Improvements and their outcomes', 'Each ticket that said which number it should move, and what happened 14 days after it merged. Not yet means the 14-day post has not been made: the ticket merged less than 14 days ago, or more than 28 days ago, which the room does not post for.', true);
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

  function drawRedWeeks(d) {
    var w = d.redWeeks, c = card('red-weeks', 'Red runs on main', 'Red runs on main in each of the last 4 weeks, and how many were a timeout in a test the merged PR did not touch.', true);
    var total = sum(w.map(function (x) { return x.reds; }));
    if (!total) return empty(c, 'No red run on main in the last 4 weeks.');
    var rows = w.map(function (x) { return [x.from.slice(0, 10) + ' to ' + x.to.slice(0, 10), x.reds, x.timeouts]; });
    var box = document.createElement('div');
    box.className = 'dora';
    box.innerHTML = rows.map(function (r) { return '<div class="tile"><div class="k">' + esc(r[0]) + '</div><div class="v">' + esc(r[1]) + '</div><div class="d">' + esc(r[2]) + ' of them a timeout in an untouched test</div></div>'; }).join('');
    c.appendChild(box);
    table(c, ['Week', 'Red runs', 'Timeouts in untouched tests'], rows);
  }

  function drawMerged(d) {
    var c = card('merged', 'Merged per day', 'How much gets done, and how much needed you to merge it. The line is the tickets in Ready each day.');
    var days = d.merged.days, ready = d.ready.days;
    var sampled = ready.filter(function (x) { return x.ready !== null; });
    if (!sum(days.map(function (x) { return x.autopilot + x.person; })) && !sampled.length) return empty(c);
    legend(c, ['By Autopilot', 'By you']);
    var labels = days.map(function (x) { return dayText(x.day); });
    stackedBars(c, labels, [{ name: 'By Autopilot', vals: days.map(function (x) { return x.autopilot; }) }, { name: 'By you', vals: days.map(function (x) { return x.person; }) }], String, { whole: true });
    if (sampled.length) {
      legend(c, ['Ready'], [SERIES[2]]);
      lineChart(c, sampled.map(function (x) { return dayText(x.day); }), sampled.map(function (x) { return x.ready; }), niceMax(Math.max.apply(null, sampled.map(function (x) { return x.ready; })), true), String, 'Ready', SERIES[2]);
    }
    table(c, ['Day', 'By Autopilot', 'By you', 'Ready'], days.map(function (x, i) { return [x.day, x.autopilot, x.person, ready[i].ready === null ? '' : ready[i].ready]; }));
  }
  function drawNewTickets(d) {
    var n = d.newTickets, c = card('new-tickets', 'New tickets per merged PR', n.total ? n.total + ' new tickets from sessions for ' + n.merged + ' merged PRs' + (n.perMergedPr === null ? '.' : ', ' + n.perMergedPr + ' for each PR. A rise means sessions file work that is not a real bug. The table counts them by role: Dev, reviewer, PM and manager. Tickets you file are not counted.') : 'Tickets sessions filed, set against the PRs merged. Follow-ups, hand checks and polish are notes, so this stays low. A proposal counts when it is proposed, even if the PM drops it.', true);
    var f = d.form;
    if (f) note(c, f.total ? f.share + '% of the ' + f.total + ' tickets filed in this range had all parts of the ticket form; ' + f.needDetail + ' carry the mark needs detail.' : 'No ticket was filed in this range, so there is no share of tickets with all parts of the form.');
    if (!n.total) return empty(c, 'No tickets filed by a session in this range.');
    table(c, ['Role', 'New tickets'], n.byRole.map(function (x) { return [x.role, x.count]; }));
    legend(c, ['New tickets', 'Merged PRs']);
    stackedBars(c, n.days.map(function (x) { return dayText(x.day); }), [{ name: 'New tickets', vals: n.days.map(function (x) { return x.filed; }) }], String, { whole: true, extra: function (i) { return [{ k: 'Merged PRs', v: String(n.days[i].merged) }]; } });
    table(c, ['Day', 'New tickets', 'Merged PRs'], n.days.map(function (x) { return [x.day, x.filed, x.merged]; }));
  }
  function drawProposals(d) {
    var n = d.proposals, c = card('proposals', 'Proposals by outcome and source', n.total ? n.total + ' proposals decided. Each bar is an outcome, split by who proposed it. Many dropped or noted proposals are noise the PM had to read.' : 'What the PM did with each proposal of a Dev, a reviewer or the Lead: filed to Ready, filed to Triage, noted or dropped.', true);
    if (!n.total) return empty(c, 'No proposal was decided in this range.');
    var names = n.sources.map(function (x) { return x.source; });
    legend(c, names);
    stackedBars(c, n.outcomes.map(function (o) { return o.label; }), names.map(function (name, i) { return { name: name, vals: n.outcomes.map(function (o) { return o.bySource[i].count; }) }; }), String, { whole: true });
    table(c, ['Outcome'].concat(names, ['All']), n.outcomes.map(function (o) { return [o.label].concat(o.bySource.map(function (x) { return x.count; }), [o.count]); }));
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
    if (lobbyOn()) directory(c, rows);
    else drawReasons(c, rows);
    table(c, ['Outcome', 'Tickets', 'Top reasons'], rows.map(function (r) { return [r.k, r.v, r.extra.map(function (x) { return x.k + ' (' + x.v + ')'; }).join(', ')]; }));
  }
  function drawReasons(c, rows) {
    hBars(c, rows, String);
    var list = document.createElement('ul');
    list.className = 'reasons';
    list.innerHTML = rows.filter(function (r) { return r.extra.length; }).map(function (r) {
      return '<li><b>' + esc(r.k) + '</b>: ' + r.extra.map(function (x) { return esc(x.k) + ' (' + esc(x.v) + ')'; }).join(', ') + '</li>';
    }).join('');
    c.appendChild(list);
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
  function drawRelayFixed(d) {
    var c = card('relay-fixed', 'Jams the relay fixed', 'The jams the relay fixed by itself, by kind and worker, per day for the last 7 days. A kind you fixed by hand while the relay fixed none shows on Needs you.');
    var f = d.relayFixed;
    if (!f.rows.length) return empty(c, 'The relay fixed no jams in the last 7 days.');
    var names = f.rows.map(function (r) { return r.workerLabel + ': ' + r.label; });
    legend(c, names);
    stackedBars(c, f.days.map(dayText), f.rows.map(function (r, k) { return { name: names[k], vals: r.days }; }), String, { whole: true });
    table(c, ['Worker', 'Kind'].concat(f.days.map(dayText), ['Total']), f.rows.map(function (r) { return [r.workerLabel, r.label].concat(r.days, [r.total]); }));
  }
  function drawCameBack(d) {
    var c = card('came-back', 'Jams that came back', 'The jams of a kind marked fixed: the fix did not hold. A jam of a kind that is open, handled or by design is not listed.');
    if (!d.cameBack) return empty(c, 'The jam log did not answer.');
    var rows = d.cameBack;
    if (!rows.length) return empty(c, 'No jam came back in this range.');
    var ul = document.createElement('ul');
    ul.className = 'reasons';
    ul.innerHTML = rows.map(function (j) { return '<li><b>' + esc(j.label) + '</b>: ' + esc(j.pr || j.ticket || 'no ticket or PR') + ', ' + esc(j.at.slice(0, 16).replace('T', ' ')) + ' UTC</li>'; }).join('');
    c.appendChild(ul);
    table(c, ['Kind', 'Ticket', 'PR', 'When'], rows.map(function (j) { return [j.label, j.ticket || '', j.pr || '', j.at]; }));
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
    if (lobbyOn()) elevator(c, d.rounds.prs, rows);
    else hBars(c, rows, String);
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
    var delay = card('delay', 'Relay delay', 'How late the relay\'s own work runs, the 99th percentile of each 5 minutes in milliseconds, the highest in each bucket. The room feels slow when it is high.');
    if (!lag.length) empty(delay, 'No data yet');
    else {
      var dmax = Math.max(100, Math.ceil(Math.max.apply(null, lag.map(function (p) { return p.delayMs; })) / 100) * 100);
      lineChart(delay, lx, lag.map(function (p) { return p.delayMs; }), dmax, function (v) { return Math.round(v) + ' ms'; }, 'Delay', SERIES[1]);
      table(delay, ['Time', 'Delay ms'], lag.map(function (p, i) { return [lx[i], p.delayMs]; }));
    }
    var mem = card('memory', 'Room memory', 'Memory programs hold, the line, against the most the room may use. The file cache, which the system frees when programs need room, is not counted, and is in the table. A red mark is a program the system killed for lack of memory.');
    if (!pts.length) empty(mem, 'No data yet');
    else {
      var gb = function (v) { return v >= 1024 ? (Math.round(v / 102.4) / 10) + ' GB' : Math.round(v) + ' MB'; };
      var mainOf = function (p) { return p.programMb === null ? p.memoryMb : p.programMb; };
      var mmax = Math.max.apply(null, pts.map(function (p) { return Math.max(mainOf(p), p.limitMb); }));
      legend(mem, ['Program memory', 'Limit', 'Killed', 'Low-load mode on or off'], [SERIES[2], 'var(--pane-strong)', '#d33', LOW_LOAD]);
      memoryChart(mem, xs, pts, mmax, gb, mainOf, d.load.lowLoad && d.load.lowLoad.marks);
      table(mem, ['Time', 'Program MB', 'Cache MB', 'Total MB', 'Limit MB', 'Killed'], pts.map(function (p, i) { return [xs[i], p.programMb === null ? 'n/a' : p.programMb, p.cacheMb === null ? 'n/a' : p.cacheMb, p.memoryMb, p.limitMb, p.killed ? 'yes' : '']; }));
      normalRange(mem, pts[pts.length - 1], d.load.baseline, gb);
      lowLoadNote(mem, d.load.lowLoad);
    }
  }
  function lowLoadNote(c, low) {
    if (!low) return;
    var p = document.createElement('p');
    p.className = 'tokens-note low-load-note';
    p.dataset.on = String(low.on);
    p.textContent = 'Low-load mode is ' + (low.on ? 'on' : 'off') + '. ' + low.why + (low.marks.length ? ' Orange lines mark when it turned on (solid) or off (dashed).' : '');
    c.appendChild(p);
  }
  function normalRange(c, last, baseline, gb) {
    var pct = function (v) { return v === null || v === undefined ? 'n/a' : (Math.round(v * 1000) / 10) + '%'; };
    var base = baseline && baseline.current ? baseline.current.baseline : null, ready = !!base && base.state === 'ready';
    var names = [['memory', 'memoryShare', 'Memory use'], ['cpu', 'cpuShare', 'CPU use'], ['memoryPressure', 'memoryPressure', 'Memory pressure'], ['cpuPressure', 'cpuPressure', 'CPU pressure']];
    var section = document.createElement('div');
    section.className = 'normal-range';
    section.dataset.state = ready ? 'ready' : 'learning';
    var head = 'Real memory use: ' + (last.programMb === null ? 'n/a' : gb(last.programMb) + ' of ' + gb(last.limitMb) + ' (' + pct(last.memoryShare) + ')') + ', without the file cache.';
    var t = document.createElement('table');
    t.className = 'data normal';
    t.innerHTML = '<tr><th>Value</th><th>Now</th><th>Normal</th><th>High</th></tr>' + names.map(function (n) {
      return '<tr data-value="' + n[0] + '"><td>' + esc(n[2]) + '</td><td>' + esc(pct(last[n[1]])) + '</td><td>' + esc(ready ? pct(base.median[n[0]]) : 'still learning') + '</td><td>' + esc(ready ? pct(base.top[n[0]]) : 'still learning') + '</td></tr>';
    }).join('');
    var said = ready ? 'Normal is the usual level on this machine, from ' + base.samples + ' samples over ' + base.days + ' days. High is the level only the busiest tenth of samples pass.'
      : 'Still learning what is normal: ' + (base ? base.days : 0) + ' of ' + (base ? base.needsDays : 3) + ' days so far, counted over samples taken while a desk was working.';
    var p1 = document.createElement('p'), p2 = document.createElement('p');
    p1.className = p2.className = 'tokens-note';
    p1.textContent = head;
    p2.textContent = said;
    section.appendChild(p1);
    section.appendChild(t);
    section.appendChild(p2);
    c.appendChild(section);
  }
  function drawHealthMemory(d) {
    var h = d.health, pts = h.memory.points, xs = pts.map(function (p) { return timeText(p.at); }), hours = {};
    h.memory.events.forEach(function (e) { hours[e.at.slice(0, 13)] = e; });
    var gb = function (v) { return v >= 1024 ? (Math.round(v / 102.4) / 10) + ' GB' : Math.round(v) + ' MB'; };
    var mem = card('health-memory', 'Memory used and the limit', 'Memory the programs hold, the line, against the most the container may use' + (h.memory.peakMb === null ? '.' : '. The peak since the container started is ' + gb(h.memory.peakMb) + '.') + ' A red mark is an hour with a program the system killed for lack of memory.');
    if (!pts.length) empty(mem, 'No data yet');
    else {
      var view = pts.map(function (p) { var e = hours[p.at.slice(0, 13)]; return { memoryMb: p.currentMb, limitMb: p.limitMb, programMb: p.usedMb, cacheMb: Math.max(0, p.currentMb - p.usedMb), killed: !!(e && e.oomKills) }; });
      legend(mem, ['Program memory', 'Limit', 'Killed'], [SERIES[2], 'var(--pane-strong)', '#d33']);
      memoryChart(mem, xs, view, Math.max.apply(null, pts.map(function (p) { return Math.max(p.usedMb, p.limitMb); })), gb, function (p) { return p.programMb; });
      table(mem, ['Time', 'Program MB', 'Total MB', 'Limit MB'], pts.map(function (p, i) { return [xs[i], p.usedMb, p.currentMb, p.limitMb]; }));
    }
    var ev = card('health-events', 'Limit hits and killed programs, per hour', 'How often the container hit its memory limit, and how many programs the system killed, in each hour. A hit is not a kill: the system first frees cache. Any bar here is worth a look.');
    var rows = h.memory.events;
    if (!rows.length) empty(ev, 'No data yet');
    else {
      legend(ev, ['Limit hits', 'Killed programs']);
      stackedBars(ev, rows.map(function (e) { return timeText(e.at); }), [{ name: 'Limit hits', vals: rows.map(function (e) { return e.limitHits; }) }, { name: 'Killed programs', vals: rows.map(function (e) { return e.oomKills; }) }], String, { whole: true });
      table(ev, ['Hour', 'Limit hits', 'Killed programs'], rows.map(function (e) { return [timeText(e.at), e.limitHits, e.oomKills]; }));
    }
  }
  function drawHealthProcesses(d) {
    var h = d.health, pts = h.processes.points, xs = pts.map(function (p) { return timeText(p.at); });
    var c = card('health-processes', 'Processes', 'The most of each kind running in each period: Claude sessions, Chrome, and node processes in a task checkout. The table adds how many of those belong to a done task, which the relay stops.');
    if (!pts.length) return empty(c, 'No data yet');
    var names = ['Claude sessions', 'Chrome', 'node in a checkout'], keys = ['claude', 'chrome', 'node'];
    legend(c, names);
    var max = Math.max.apply(null, pts.map(function (p) { return sum(keys.map(function (k) { return p[k]; })); }));
    stackedArea(c, xs, keys.map(function (k, i) { return { name: names[i], vals: pts.map(function (p) { return p[k]; }) }; }), Math.max(1, Math.ceil(max)), function (v) { return Math.round(v) + ' processes'; });
    table(c, ['Time', 'Claude sessions', 'Chrome', 'node in a checkout', 'of them in a done task'], pts.map(function (p, i) { return [xs[i], p.claude, p.chrome, p.node, p.nodeDone]; }));
    if (h.groups.length) table(c, ['Most memory now', 'Processes', 'MB'], h.groups.map(function (g) { return [g.name, g.count, g.mb]; }));
  }
  function facts(c, rows) {
    var t = document.createElement('table');
    t.className = 'facts';
    t.innerHTML = rows.map(function (r) { return '<tr' + (r[2] ? ' class="warn"' : '') + '><td>' + esc(r[0]) + '</td><td>' + esc(r[1]) + '</td></tr>'; }).join('');
    c.appendChild(t);
  }
  function whenText(at) { return at ? at.slice(0, 10) + ' ' + at.slice(11, 16) + ' UTC' : 'unknown'; }
  function drawHealthUptime(d) {
    var u = d.health.uptime, h = d.health.host;
    var c = card('health-uptime', 'Uptime and the session host', 'When the container, the session host and the relay last started, the reloads of the relay since the container started, and the session host as one row. Memory is what the host holds now (VmRSS) and at its peak (VmHWM). Sessions held is the live sessions under the host, against the sessions the relay thinks it has: they should be the same. Zombies are children of the host that ended and nobody collected. The socket answers when the relay has an open link to the host. Restore is what the last start brought back. Store is where the room keeps its state (files or postgres), with when it last wrote a save, how many saves wait to be written, and, for postgres, when the last backup ran. Saves that wait for 5 minutes, or a backup older than 36 hours, are on Needs you.');
    var rows = [['Container started', whenText(u.containerSince)], ['Session host started', whenText(u.hostSince)], ['Relay started', whenText(u.relaySince)], ['Relay reloads since the container started', u.reloads], ['Message version, relay and host', u.versions.relay + ' and ' + (u.versions.host === null ? 'none yet' : u.versions.host), u.versions.differs]];
    if (h) {
      var restore = h.restore.done ? h.restore.back + ' of ' + h.restore.saved + ' brought back' + (h.restore.failed ? ', ' + h.restore.failed + ' failed' : '') : 'still running';
      rows = rows.concat([['Session host memory', h.memoryMb + ' MB' + (h.peakMb === null ? '' : ' (peak ' + h.peakMb + ' MB)')], ['Session host CPU time', h.cpuSeconds === null ? 'n/a' : Math.round(h.cpuSeconds / 6) / 10 + ' min'], ['Sessions held, against the relay', h.held + ' of ' + h.relayHolds, h.held !== h.relayHolds], ['Zombies', h.zombies], ['Open files', h.openFiles === null ? 'n/a' : h.openFiles], ['Socket answers', h.socketAnswers ? 'yes' : 'no', !h.socketAnswers], ['Restore after the last start', restore, h.restore.failed > 0]]);
    } else rows.push(['Session host', 'not running']);
    var st = d.health.store;
    if (st) {
      var b = st.backup;
      rows = rows.concat([['Store', st.store], ['Last save written', whenText(st.lastSaveAt)], ['Saves waiting', st.queue, st.queue > 0]]);
      var mi = d.health.mirror;
      if (mi) rows = rows.concat([['Mirror tickets', mi.tickets], ['Mirror writes waiting', mi.queue, mi.queue > 0], ['Oldest unsent mirror write', mi.oldest ? whenText(mi.oldest) : 'none', !!mi.stuck], ['Last mirror compare', mi.compare ? whenText(mi.compare.at) + ', ' + mi.compare.count + (mi.compare.count === 1 ? ' difference' : ' differences') : 'none yet', !!mi.compare && mi.compare.count > 0]]);
      var ts = d.health.ticketStore;
      if (ts) rows = rows.concat([['Ticket store', ts.store], ['Last good read from it', ts.lastGoodReadAt ? whenText(ts.lastGoodReadAt) : 'none yet'], ['Last error from it', ts.lastError || 'none', !!ts.since], ['Writes waiting for it', ts.queue, ts.queue > 0]]);
      var rc = d.health.records;
      if (rc) rows.push(['Complete Jira records, last ' + rc.days + ' days', rc.error ? 'not read: ' + rc.error : rc.share === null ? 'no finished tickets' : rc.share + '% (' + rc.complete + ' of ' + rc.checked + ')', !!rc.error || (rc.share !== null && rc.share < 100)]);
      if (b) rows.push(['Last backup', b.at === null ? 'none yet' : whenText(b.at) + (b.ok === false ? ', and the last try failed' : ''), b.ok === false]);
    }
    var eg = d.health.egress;
    if (eg) rows = rows.concat([['Egress mode', eg.mode, eg.mode === 'log']], eg.hosts.map(function (x) { return [(eg.mode === 'log' ? 'Would refuse ' : 'Refused ') + x.host + ' in ' + eg.days + ' days', x.count + (x.count === 1 ? ' time' : ' times') + ', last ' + whenText(x.last), true]; }));
    var wp = d.health.wip;
    if (wp) rows = rows.concat(wp.tasks.map(function (t) { return ['Last good snapshot, task ' + t.id, t.lastGoodAt ? whenText(t.lastGoodAt) + (t.error ? ', and the last try failed: ' + t.error : '') : 'none yet' + (t.error ? ': ' + t.error : ''), !!t.error]; }));
    facts(c, rows);
    table(c, ['Measure', 'Value'], rows);
    var words = [u.warning].concat(h ? h.warnings : []).filter(Boolean);
    if (words.length) { var w = document.createElement('p'); w.className = 'q warning'; w.textContent = words.join(' '); c.appendChild(w); }
  }
  function drawHealthRestarts(d) {
    var rs = d.health.restarts, names = { oom: 'Out of memory', restart: 'A restart or a new image', unknown: 'Unknown' };
    var c = card('health-restarts', 'Container restarts', 'Each time the container started again, with the cause when the relay can tell. Out of memory: the system killed programs near the last reading, or memory was at 95% of the limit. A restart or a new image: the relay was told to stop first. Unknown: neither, such as a crash or a power cut. The relay keeps the last 20.');
    if (!rs.length) return empty(c, 'No restarts seen yet');
    var rows = rs.map(function (r) { return [whenText(r.at), names[r.cause] || r.cause]; });
    facts(c, rows);
    table(c, ['Time', 'Cause'], rows);
  }
  function drawHealthPauses(d) {
    var p = d.pauses, c = card('health-pauses', 'Pauses by the manager', 'How many times the manager paused the room in each month, how many the person or the manager judged needed (yes, partly, no, no answer yet), and how long the room was paused.');
    if (!p || !p.months.length) return empty(c, 'The manager has not paused the room');
    function minutesText(m) { return m >= 60 ? Math.floor(m / 60) + ' h ' + (m % 60) + ' min' : m + ' min'; }
    var rows = p.months.concat([p.total]).map(function (m) { return [m.month || 'All', m.pauses, m.yes, m.partly, m.no, m.none, minutesText(m.minutes)]; });
    facts(c, rows.map(function (r) { return [r[0] + ': ' + r[1] + (r[1] === 1 ? ' pause' : ' pauses'), r[2] + ' yes, ' + r[3] + ' partly, ' + r[4] + ' no, ' + r[5] + ' no answer, paused ' + r[6]]; }));
    table(c, ['Month', 'Pauses', 'Yes', 'Partly', 'No', 'No answer', 'Time paused'], rows);
  }
  function drawHealthMutation(d) {
    var m = d.mutation, c = card('health-mutation', 'Mutation score of the plan modules', 'For each plan module, the share of small wrong versions of its code that its tests catch. A wrong version no test catches is a line no test guards.');
    if (!m || !m.modules.length) return empty(c, 'No mutation scores are kept');
    var made = m.modules.reduce(function (a, x) { return a + x.made; }, 0), caught = m.modules.reduce(function (a, x) { return a + x.caught; }, 0);
    facts(c, [['All modules', (made ? Math.floor(1000 * caught / made) / 10 : 100) + '% (' + caught + ' of ' + made + ')'], ['Lowest', m.modules[0].module + ' ' + m.modules[0].percent + '%']]);
    table(c, ['Module', 'Score (%)', 'Caught', 'Made'], m.modules.map(function (x) { return [x.module, x.percent, x.caught, x.made]; }));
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
    table(c, ['Label', 'Findings', 'Fix now', 'False alarms', 'Fixed', 'Unmeasured', 'False alarms of decided (%)'], f.labels.map(function (l) { return [l.label, l.count, l.fixNow, l.falseAlarms, l.fixed, l.unmeasured, l.falseAlarmShare === null ? '' : l.falseAlarmShare]; }));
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
  function drawZero(d) {
    var z = d.zero, c = card('zero', 'Zero target', 'Minutes the room was quiet while work was available, and jams fixed by hand. The target for both is 0.', true);
    var xs = z.days.map(function (x) { return dayText(x.day); });
    var rows = [['Quiet minutes', 'quietMinutes', SERIES[0]], ['Jams fixed by hand', 'jamsFixedByHand', SERIES[1]]];
    rows.forEach(function (r) {
      var vals = z.days.map(function (x) { return x[r[1]]; }), p = document.createElement('p');
      p.className = 'sub';
      p.textContent = r[0] + ': ' + z[r[1]] + ' in this range (target ' + z.target + ').';
      c.appendChild(p);
      lineChart(c, xs, vals, niceMax(Math.max.apply(null, vals), true), function (v) { return String(Math.round(v)); }, r[0], r[2], z.target);
    });
    table(c, ['Day', 'Quiet minutes', 'Jams fixed by hand'], z.days.map(function (x) { return [x.day, x.quietMinutes, x.jamsFixedByHand]; }));
  }
  function drawHeadToHead(d) {
    var list = d.headToHead || [], c = card('head-to-head', 'Head-to-head', list.length ? list.length + ' tickets run twice, once for each skill set. You pick the winner.' : 'Two runs of one ticket side by side. None started.', true);
    if (!list.length) return empty(c, 'No head-to-head started.');
    list.forEach(function (p) {
      c.appendChild(window.officeHeadToHead.render(p));
    });
  }
  function drawShadow(d) {
    var rows = (d.shadow && d.shadow.agreement) || [], c = card('shadow', 'Shadow agreement', rows.length ? 'What each rung that is off would have done, against what you did. All cases of this channel, not only this range.' : 'What each rung that is off would have done, against what you did. Shadow mode is off or has no cases yet.', true);
    if (!rows.length) return empty(c, 'No shadow cases yet.');
    var names = { 3: 'Rung 3, the Lead starts', 4: 'Rung 4, the Lead merges', 5: 'Rung 5, Autopilot' };
    var t = document.createElement('table');
    t.className = 'data';
    t.innerHTML = '<tr>' + ['Rung', 'Kind', 'Matches', 'Misses', 'Wrong moves', 'Cases'].map(function (h) { return '<th>' + esc(h) + '</th>'; }).join('') + '</tr>' + rows.map(function (r) {
      return '<tr data-rung="' + esc(r.rung) + '" data-kind="' + esc(r.kind) + '">' + [names[r.rung] || 'Rung ' + r.rung, r.kind, r.matches, r.misses, r.wrongMoves, r.cases].map(function (x) { return '<td>' + esc(x) + '</td>'; }).join('') + '</tr>';
    }).join('');
    c.appendChild(t);
  }
  function drawLeftovers(d) {
    var l = d.leftovers, c = card('leftovers', 'Processes left in done tasks', l.total ? l.total + ' processes stopped in ' + l.stops + ' stops. Each one was left running in the checkout of a task that was done, and held memory.' : 'Processes a test run left running in the checkout of a done task. The relay stops them when a task is done and every 10 minutes.', true);
    if (!l.total) return empty(c, 'None stopped in this range.');
    stackedBars(c, l.days.map(function (x) { return dayText(x.day); }), [{ name: 'Stopped', vals: l.days.map(function (x) { return x.count; }) }], String, { whole: true });
    table(c, ['Day', 'Stopped'], l.days.map(function (x) { return [x.day, x.count]; }));
  }
  function drawGithub(d) {
    var g = d.github, c = card('github', 'Requests to GitHub', g.total ? g.total + ' requests in this range, at most ' + g.busiest + ' in one hour.' : 'How many requests the relay sent to GitHub each hour, by kind.', true);
    if (!g.total) return empty(c, 'No requests counted in this range.');
    var keys = Object.keys(g.sorts), names = keys.map(function (k) { return g.sorts[k]; });
    legend(c, names);
    stackedBars(c, g.hours.map(function (x) { return x.hour.slice(5, 13).replace('T', ' ') + ':00'; }), keys.map(function (k, i) { return { name: names[i], vals: g.hours.map(function (x) { return x[k]; }) }; }), String, { whole: true });
    table(c, ['Kind', 'Requests'], keys.map(function (k) { return [g.sorts[k], g.counts[k]]; }));
  }
  function drawPm(d) {
    var c = card('pm', 'PM', 'Tickets the PM checked, and what it did with them.', true);
    if (!d.pm.available) return empty(c, 'No data yet. This fills in once the PM keeps its verdicts.');
    var days = d.pm.days, names = ['Held', 'Closed', 'Merged', 'Moved'], keys = ['held', 'closed', 'merged', 'moved'];
    var ck = d.pm.checks;
    var split = document.createElement('p');
    split.className = 'sub';
    split.textContent = 'Checks before a start: ' + ck.byCode + ' answered by code, ' + ck.toPm + ' sent to the PM, ' + (ck.unanswered || 0) + ' unanswered.';
    c.appendChild(split);
    legend(c, names);
    var series = keys.map(function (k, i) { return { name: names[i], vals: days.map(function (x) { return x[k]; }) }; });
    stackedBars(c, days.map(function (x) { return dayText(x.day); }), series, String, { whole: true, extra: function (i) { return [{ k: 'Checked', v: String(days[i].checked) }]; } });
    table(c, ['Day', 'Checked'].concat(names), days.map(function (x) { return [x.day, x.checked].concat(keys.map(function (k) { return x[k]; })); }));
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

  function drawUndone(d) {
    var u = d.undone;
    var c = card('undone', 'Relay actions you undid', u.total ? u.total + (u.total === 1 ? ' action' : ' actions') + ' of the relay, Autopilot or the Lead that you put back within 24 hours.' : 'Actions of the relay, Autopilot or the Lead that you put back within 24 hours: a task moved back, a ticket brought back, a Dev stopped.', true);
    if (!u.total) return empty(c, 'None in this range.');
    var list = document.createElement('ul');
    list.className = 'reasons';
    list.innerHTML = u.items.map(function (x) { return '<li><b>' + esc(x.worker) + '</b> ' + esc(x.what) + '. You ' + esc(x.undid) + ' ' + esc(x.minutes) + ' ' + (x.minutes === 1 ? 'minute' : 'minutes') + ' later.</li>'; }).join('');
    c.appendChild(list);
    table(c, ['Worker', 'Undone', 'Tasks moved back', 'Tickets brought back', 'Devs stopped'], u.workers.map(function (w) { return [w.worker, w.count, w.kinds.move, w.kinds.ticket, w.kinds.restart]; }));
  }

  function tokensText(n) { return n >= 1e6 ? (Math.round(n / 1e5) / 10) + 'M' : n >= 1e3 ? Math.round(n / 1e3) + 'k' : String(Math.round(n)); }
  function flipHtml(text, size) {
    return '<span class="fl-row ' + size + '" role="img" aria-label="' + esc(text) + '" data-text="' + esc(text) + '">' + Dials.flipText(text).map(function (ch, i) {
      return '<span class="fl' + (ch === ' ' ? ' sp' : '') + '" style="--i:' + i + '" aria-hidden="true">' + esc(ch === ' ' ? ' ' : ch) + '</span>';
    }).join('') + '</span>';
  }
  function goodLine(c, words) {
    var p = document.createElement('p');
    p.className = 'good';
    p.innerHTML = '<b>Good looks like:</b> ' + esc(words);
    c.querySelector('header > div').appendChild(p);
  }
  function lobbyBody(c, html) {
    var box = document.createElement('div');
    box.className = 'lobby-body';
    box.innerHTML = html;
    c.appendChild(box);
    return box;
  }

  function elevator(c, prs, rows) {
    var top = Math.max.apply(null, rows.map(function (r) { return r.v; })), lit = rows.map(function (r) { return r.v === top; }).indexOf(true);
    var box = lobbyBody(c, '<div class="elevator">' + rows.map(function (r, i) {
      var floor = prs[i].rounds === '1' ? '1' : prs[i].rounds === '2' ? '2' : '3+';
      return '<div class="lamp' + (i === lit ? ' lit' : '') + '" data-floor="' + esc(floor) + '"><b>' + esc(floor) + '</b><span>' + esc(r.v + (r.v === 1 ? ' PR' : ' PRs') + (i === lit ? ', most common' : '')) + '</span></div>';
    }).join('') + '</div>');
    box.querySelectorAll('.lamp').forEach(function (lamp, i) {
      lamp.addEventListener('pointermove', function (ev) { showTip(ev, rows[i].k, [{ k: 'PRs', v: String(rows[i].v) }]); });
      lamp.addEventListener('pointerleave', hideTip);
    });
  }
  function directory(c, rows) {
    var box = lobbyBody(c, '<ul class="directory">' + rows.map(function (r) {
      var why = r.extra[0];
      return '<li><span class="name">' + esc(r.k) + '</span><span class="leader"></span><span class="n">' + esc(r.v) + '</span>' + (why ? '<span class="why">top reason: ' + esc(why.k) + ' (' + esc(why.v) + ')</span>' : '') + '</li>';
    }).join('') + '</ul>');
    box.querySelectorAll('li').forEach(function (li, i) {
      li.addEventListener('pointermove', function (ev) { showTip(ev, rows[i].k, [{ k: 'Tickets', v: String(rows[i].v) }].concat(rows[i].extra)); });
      li.addEventListener('pointerleave', hideTip);
    });
  }

  var ZONE_WORD = { green: 'Good', amber: 'Watch', red: 'Act', none: 'No data' };
  function infoOf(key) { return key.indexOf('cache-') === 0 ? 'dial:cache' : 'dial:' + key; }
  function dialHtml(x) {
    var speed = x.style === 'speedometer', face = speed ? 'speed' : 'gauge', cx = 100, cy = 100, i;
    var svg = '<circle class="face-' + face + '" cx="100" cy="100" r="92"/>';
    x.arcs.forEach(function (a) { if (a.to > a.from) svg += '<path class="z z-' + a.zone + '" data-zone="' + a.zone + '" d="' + Dials.arcPath(cx, cy, 70, a.from, a.to) + '"/>'; });
    for (i = 0; i <= 10; i++) {
      var deg = Dials.START + Dials.SWEEP * i / 10, p = Dials.point(cx, cy, 77, deg), q = Dials.point(cx, cy, 84, deg);
      svg += '<line class="tick" x1="' + p.x.toFixed(1) + '" y1="' + p.y.toFixed(1) + '" x2="' + q.x.toFixed(1) + '" y2="' + q.y.toFixed(1) + '"/>';
    }
    var lo = Dials.point(cx, cy, 52, Dials.START), hi = Dials.point(cx, cy, 52, Dials.START + Dials.SWEEP);
    svg += '<text class="dial-end on-' + face + '" x="' + (lo.x - 4).toFixed(1) + '" y="' + (lo.y + 18).toFixed(1) + '" text-anchor="middle">' + esc(x.scale.min) + '</text><text class="dial-end on-' + face + '" x="' + (hi.x + 4).toFixed(1) + '" y="' + (hi.y + 18).toFixed(1) + '" text-anchor="middle">' + esc(x.scale.max) + '</text>';
    svg += '<line class="needle needle-' + face + '" x1="100" y1="100" x2="100" y2="38" transform="rotate(' + x.angle + ' 100 100)" data-angle="' + x.angle + '"/><circle class="hub-' + face + '" cx="100" cy="100" r="7"/>';
    svg += '<text class="dial-num on-' + face + '" x="100" y="150">' + esc(x.text) + '</text>';
    return '<div class="dial" id="dial-' + x.key + '" data-dial="' + x.key + '" data-info-id="' + infoOf(x.key) + '" data-style="' + x.style + '" data-zone="' + x.zone + '">' + infoButton(infoOf(x.key), x.title) + '<h3>' + esc(x.title) + '</h3>' +
      '<svg viewBox="0 0 200 200" role="img" aria-label="' + esc(x.title + ': ' + x.text + ', ' + ZONE_WORD[x.zone]) + '">' + svg + '</svg>' + flipHtml(x.text, 'small') +
      '<div class="sub">' + esc(x.sub) + '</div><span class="zone">' + ZONE_WORD[x.zone] + '</span></div>';
  }
  function drawDials(d) {
    var list = Dials.dials(d, { cap: cap });
    var box = document.createElement('div');
    box.className = 'dials';
    box.innerHTML = list.map(dialHtml).join('');
    box.querySelectorAll('.dial').forEach(function (el2, i) {
      var x = list[i];
      el2.addEventListener('pointermove', function (ev) {
        showTip(ev, x.title, [{ k: 'Reading', v: x.text }, { k: 'Good', v: x.limits.green, c: 'var(--green)' }, { k: 'Watch', v: x.limits.amber, c: 'var(--amber)' }, { k: 'Act', v: x.limits.red, c: 'var(--red)' }]);
      });
      el2.addEventListener('pointerleave', hideTip);
    });
    return box;
  }
  function drawBoard(d) {
    var n = d.numbers, spend = d.spend;
    var list = [
      ['Merged', String(n.merged), 'in ' + d.days + (d.days === 1 ? ' day' : ' days')],
      ['Median time to merge', minutesText(n.medianMinutes), 'start to merge'],
      ['Quiet minutes', String(n.quietMinutes), 'work was available, target 0'],
      ['Jams fixed by hand', String(n.jamsFixedByHand), 'in the jam log, target 0'],
      ['Tokens per merged ticket', spend.tokensPerMerged === null ? 'none yet' : tokensText(spend.tokensPerMerged), 'all tokens, input, cache and output']
    ];
    var box = document.createElement('div');
    box.className = 'board';
    box.innerHTML = list.map(function (t) { return '<div class="board-tile" data-info-id="tile:' + esc(t[0]) + '">' + infoButton('tile:' + t[0], t[0]) + '<div class="k">' + esc(t[0]) + '</div>' + flipHtml(t[1], 'big') + '<div class="d">' + esc(t[2]) + '</div></div>'; }).join('');
    return box;
  }
  function drawNotices(d) {
    var stall = d.stalls.kinds[0], times = stall ? stall.detected.count + stall.hand.count : 0, waits = d.waits, minutes = sum(waits.days.map(function (x) { return x.minutes; })), count = sum(waits.days.map(function (x) { return x.count; }));
    var byReason = Object.keys(waits.reasons).map(function (r) { return { name: waits.reasons[r], n: sum(waits.days.map(function (x) { return x[r]; })) }; }).sort(function (a, b) { return b.n - a.n; })[0];
    var box = document.createElement('div');
    box.className = 'notices';
    box.innerHTML = '<div class="notice" id="notice-stall" data-info-id="notice:stall">' + infoButton('notice:stall', 'Top stall') + '<h3>Top stall</h3>' + (stall ? '<p>' + esc(stall.label) + '</p><p class="d">' + esc(hoursText(stall.detected.hours + stall.hand.hours)) + ' lost, ' + esc(times) + (times === 1 ? ' time' : ' times') + '. The bug to fix next.</p>' : '<p>No stalls in this range.</p>') + '</div>' +
      '<div class="notice" id="notice-waits" data-info-id="notice:waits">' + infoButton('notice:waits', 'Waits on you') + '<h3>Waits on you</h3>' + (count ? '<p>' + esc(count) + (count === 1 ? ' wait' : ' waits') + ', ' + esc(hoursText(minutes / 60)) + ' in all</p><p class="d">Most often: ' + esc(byReason.name) + ' (' + esc(byReason.n) + ')</p>' : '<p>The room did not wait for you.</p>') + '</div>';
    return box;
  }
  function goBar() {
    var bar = document.createElement('nav');
    bar.className = 'gobar';
    bar.setAttribute('aria-label', 'Go to');
    bar.innerHTML = '<span class="go">Go to</span><a href="#floor-lobby">Lobby</a>' + Dials.FLOORS.map(function (f) { return '<a href="#floor-' + f.id + '">' + (f.id === 'b' ? 'B' : f.id === 'h' ? 'H' : f.id) + ' ' + esc(f.name) + '</a>'; }).join('') +
      '<span class="sp"></span><button type="button" id="bar-csv">Download CSV</button><button type="button" id="bar-json">Download JSON</button>';
    bar.querySelector('#bar-csv').addEventListener('click', function () { download('csv'); });
    bar.querySelector('#bar-json').addEventListener('click', function () { download('json'); });
    return bar;
  }
  function floor(id, no, name) {
    var f = document.createElement('section');
    f.className = 'floor';
    f.id = 'floor-' + id;
    f.innerHTML = '<h2 class="plate"><span class="no">' + esc(no) + '</span>' + esc(name) + '</h2>';
    var g = document.createElement('div');
    g.className = 'grid';
    f.appendChild(g);
    lobby.appendChild(f);
    return g;
  }

  function note(c, text) { var p = document.createElement('p'); p.className = 'tokens-note'; p.textContent = text; c.appendChild(p); }
  var USD_LABEL = 'Estimated at API prices. A plan with a flat fee is not a bill.';
  function usdText(n) { return n >= 100 ? '$' + Math.round(n) : '$' + (Math.round(n * 100) / 100).toFixed(2); }
  function costText(cost, n) {
    if (!cost || (!cost.usd && cost.unpriced)) return 'unpriced';
    if (!cost.usd) return 'none';
    return usdText(n === undefined ? cost.usd : n) + (cost.guess ? ' (guess)' : '') + (cost.unpriced ? ' + unpriced' : '');
  }
  function drawUsdDay(d) {
    var c = card('usd-day', 'Dollars per merged PR, by day', USD_LABEL + ' All the dollars the room spent each day, divided by the PRs merged that day.', true);
    var days = d.spend.days;
    if (!days.some(function (x) { return x.cost.usd || x.cost.unpriced; })) return empty(c);
    goodLine(c, 'a steady line. A spike is a day of big sessions, or of little merged.');
    legend(c, ['Dollars per merged PR']);
    stackedBars(c, days.map(function (x) { return dayText(x.day); }), [{ name: 'Dollars per merged PR', vals: days.map(function (x) { return x.usdPerMerged || 0; }) }], usdText, { extra: function (i) { return [{ k: 'All the day', v: costText(days[i].cost) }, { k: 'Merged', v: String(days[i].merged) }]; } });
    table(c, ['Day', 'Dollars', 'Merged', 'Dollars per merged'], days.map(function (x) { return [x.day, costText(x.cost), x.merged, x.usdPerMerged === null ? '' : costText(x.cost, x.usdPerMerged)]; }));
    note(c, 'Prices version ' + d.spend.prices.version + ', checked ' + d.spend.prices.checked + '.');
  }
  function drawUsdRoles(d) {
    var c = card('usd-roles', 'Dollars per merged PR, by role', USD_LABEL + ' What each kind of session spent on the PRs merged in the range, divided by those PRs.', true);
    var roles = d.spend.roles, names = { dev: 'Dev', reviewer: 'Reviewer', lead: 'Lead', pm: 'PM', manager: 'Manager' };
    var rows = Object.keys(roles).map(function (r, k) { return { k: names[r] || r, v: roles[r].usdPerMerged || 0, c: SERIES[k % SERIES.length], unit: 'Dollars per merged PR', extra: [{ k: 'Of merged PRs', v: costText(roles[r].costMerged) }, { k: 'All in range', v: costText(roles[r].cost) }] }; });
    if (!Object.keys(roles).some(function (r) { return roles[r].cost.usd || roles[r].cost.unpriced; })) return empty(c);
    goodLine(c, 'most of the dollars on the Dev and reviewer sessions that make the merges.');
    hBars(c, rows, usdText);
    table(c, ['Role', 'Per merged PR', 'Of merged PRs', 'All in range'], Object.keys(roles).map(function (r) { return [names[r] || r, roles[r].usdPerMerged === null ? '' : costText(roles[r].costMerged, roles[r].usdPerMerged), costText(roles[r].costMerged), costText(roles[r].cost)]; }));
    note(c, 'All PRs merged: ' + (d.spend.usdPerMerged === null ? 'none yet' : costText(d.spend.costMerged, d.spend.usdPerMerged) + ' each') + '. Prices version ' + d.spend.prices.version + ', checked ' + d.spend.prices.checked + '.');
  }
  function drawTokensDay(d) {
    var c = card('tokens-day', 'Tokens per merged ticket, by day', 'All the tokens the room used each day, divided by the tickets merged that day.', true);
    var days = d.spend.days;
    if (!sum(days.map(function (x) { return x.tokens; }))) return empty(c);
    goodLine(c, 'a steady line. A spike is a day when sessions reread a big context, or merged little.');
    legend(c, ['Tokens per merged ticket']);
    stackedBars(c, days.map(function (x) { return dayText(x.day); }), [{ name: 'Tokens per merged ticket', vals: days.map(function (x) { return x.tokensPerMerged || 0; }) }], tokensText, { extra: function (i) { return [{ k: 'Tokens', v: tokensText(days[i].tokens) }, { k: 'Merged', v: String(days[i].merged) }]; } });
    table(c, ['Day', 'Tokens', 'Merged', 'Tokens per merged'], days.map(function (x) { return [x.day, x.tokens, x.merged, x.tokensPerMerged === null ? '' : x.tokensPerMerged]; }));
  }
  function drawTokensRoles(d) {
    var c = card('tokens-roles', 'Tokens by role', 'All the tokens each kind of session used in the range, input, cache and output together.', true);
    var roles = d.spend.roles, names = { dev: 'Dev', reviewer: 'Reviewer', lead: 'Lead', pm: 'PM', manager: 'Manager' };
    var rows = Object.keys(roles).map(function (r, k) { return { k: names[r] || r, v: roles[r].tokens, c: SERIES[k % SERIES.length], unit: 'Tokens', extra: [{ k: 'Sessions', v: String(roles[r].sessions) }] }; });
    if (!sum(rows.map(function (r) { return r.v; }))) return empty(c);
    goodLine(c, 'most tokens on the Dev and reviewer sessions that make the merges, and few on the Lead, PM and manager.');
    hBars(c, rows, tokensText);
    table(c, ['Role', 'Sessions', 'Tokens'], rows.map(function (r) { return [r.k, r.extra[0].v, r.v]; }));
  }

  var KINDS = [['input', 'Input'], ['cacheWrite', 'Cache writes'], ['cacheRead', 'Cache reads'], ['output', 'Output']];
  function kindsText(x) { return KINDS.map(function (k) { return k[1].toLowerCase() + ' ' + tokensText(x[k[0]]); }).join(', '); }
  function rolesByDay(d, kind) {
    return Object.keys(d.spend.roles).map(function (r) { return { name: Dials.ROLE_NAMES[r] || r, vals: d.spend.days.map(function (x) { return x.roles[r] ? x.roles[r][kind] : 0; }) }; });
  }
  function drawTokensCache(d) {
    var c = card('tokens-cache', 'Cache hit rate by role', 'The share of the input each kind of session read from the cache: cache reads over input, cache writes and cache reads.', true);
    var list = Dials.cacheDials(d), roles = d.spend.roles;
    if (!list.some(function (x) { return x.value !== null; })) return empty(c);
    goodLine(c, Dials.CACHE_GOOD);
    var rows = list.map(function (x) { return [x.title, x.text, ZONE_WORD[x.zone], roles[x.role].turns, roles[x.role].input, roles[x.role].cacheWrite, roles[x.role].cacheRead]; });
    if (lobbyOn()) {
      var box = lobbyBody(c, '<div class="dials">' + list.map(dialHtml).join('') + '</div>');
      box.querySelectorAll('.dial').forEach(function (el2, i) {
        var x = list[i];
        el2.addEventListener('pointermove', function (ev) {
          showTip(ev, x.title, [{ k: 'Reading', v: x.text }, { k: 'Turns', v: String(roles[x.role].turns) }, { k: 'Cache reads', v: tokensText(roles[x.role].cacheRead) }, { k: 'Good', v: x.limits.green, c: 'var(--green)' }, { k: 'Watch', v: x.limits.amber, c: 'var(--amber)' }, { k: 'Act', v: x.limits.red, c: 'var(--red)' }]);
        });
        el2.addEventListener('pointerleave', hideTip);
      });
    } else {
      var seen = list.filter(function (x) { return x.value !== null; }), none = list.filter(function (x) { return x.value === null; });
      hBars(c, seen.map(function (x, k) { return { k: x.title, v: x.value, c: SERIES[k % SERIES.length], tip: [{ k: 'Cache hit', v: x.text }, { k: 'Turns', v: String(roles[x.role].turns) }] }; }), function (v) { return Math.round(v * 10) / 10 + '%'; });
      if (none.length) {
        var note = document.createElement('p');
        note.className = 'tokens-note';
        note.textContent = 'No turns, so no rate: ' + none.map(function (x) { return x.title; }).join(', ') + '.';
        c.appendChild(note);
      }
    }
    table(c, ['Role', 'Cache hit', 'Zone', 'Turns', 'Input', 'Cache writes', 'Cache reads'], rows);
  }
  function drawTokensWrites(d) {
    var c = card('tokens-writes', 'Cache writes by role, by day', 'The tokens each kind of session wrote to the cache each day. A write costs more than a read, so many writes mean the cache was gone.', true);
    var days = d.spend.days, series = rolesByDay(d, 'cacheWrite');
    if (!sum(days.map(function (x) { return x.cacheWrite; }))) return empty(c);
    goodLine(c, 'low, steady writes. A big day is a session that came back after the cache ran out, and wrote its whole context again.');
    legend(c, series.map(function (s) { return s.name; }));
    stackedBars(c, days.map(function (x) { return dayText(x.day); }), series, tokensText);
    table(c, ['Day', 'All'].concat(series.map(function (s) { return s.name; })), days.map(function (x, i) { return [x.day, x.cacheWrite].concat(series.map(function (s) { return s.vals[i]; })); }));
  }
  function drawTokensRoleDay(d) {
    var c = card('tokens-role-day', 'Tokens by role, by day', 'All the tokens each kind of session used each day, input, cache and output together.', true);
    var days = d.spend.days, series = rolesByDay(d, 'tokens');
    if (!sum(days.map(function (x) { return x.tokens; }))) return empty(c);
    goodLine(c, 'the Dev and reviewer bands tall on the days that merge, and the Lead, PM and manager bands thin.');
    legend(c, series.map(function (s) { return s.name; }));
    stackedBars(c, days.map(function (x) { return dayText(x.day); }), series, tokensText);
    table(c, ['Day', 'All'].concat(series.map(function (s) { return s.name; })), days.map(function (x, i) { return [x.day, x.tokens].concat(series.map(function (s) { return s.vals[i]; })); }));
  }
  function drawTokensBiggest(d) {
    var c = card('tokens-biggest', 'Biggest sessions', 'The sessions that used the most tokens in the range, with the kinds of token and the turns of each.', true);
    var list = d.spend.biggest;
    if (!list.length) return empty(c);
    goodLine(c, 'no one session far above the rest. A giant session is one that kept going, rereading a big context each turn.');
    facts(c, list.map(function (x) { return [(Dials.ROLE_NAMES[x.role] || x.role) + ', ' + (x.ticket ? 'ticket ' + x.ticket : 'no ticket'), tokensText(x.tokens) + ' (' + kindsText(x) + '), ' + x.turns + (x.turns === 1 ? ' turn' : ' turns')]; }));
    table(c, ['Role', 'Ticket', 'Tokens', 'Input', 'Cache writes', 'Cache reads', 'Output', 'Turns'], list.map(function (x) { return [Dials.ROLE_NAMES[x.role] || x.role, x.ticket || 'none', x.tokens, x.input, x.cacheWrite, x.cacheRead, x.output, x.turns]; }));
  }
  function drawTokensNone(d) {
    var c = card('tokens-none', 'Tokens with no ticket', 'The tokens of sessions that had no ticket, such as the Lead, the PM and the manager between tickets, by kind.');
    var n = d.spend.noTicket;
    if (!n.tokens) return empty(c);
    goodLine(c, 'a small share of all tokens. Most of the spend should sit under a ticket.');
    var share = d.spend.tokens ? Math.round(n.tokens / d.spend.tokens * 100) : 0;
    var rows = KINDS.map(function (k, i) { return { k: k[1], v: n[k[0]], c: SERIES[i], unit: 'Tokens' }; });
    hBars(c, rows, tokensText);
    table(c, ['Kind', 'Tokens'], rows.map(function (r) { return [r.k, r.v]; }).concat([['All with no ticket', n.tokens + ' (' + share + '% of all tokens)']]));
  }

  var DRAW = {
    improving: drawImproving, moves: drawMoves, wakes: drawWakes, traces: drawTraces, dora: drawDora, 'red-weeks': drawRedWeeks, merged: drawMerged, 'new-tickets': drawNewTickets, proposals: drawProposals, 'per-ticket': drawPerTicket, where: drawWhere, outcomes: drawOutcomes,
    stalls: drawStalls, 'relay-fixed': drawRelayFixed, 'came-back': drawCameBack, waits: drawWaits, rounds: drawRounds, findings: drawFindings, refused: drawRefused, leftovers: drawLeftovers, 'head-to-head': drawHeadToHead, shadow: drawShadow, github: drawGithub, zero: drawZero, desks: drawDesks, cpu: drawLoad, delay: drawLoad,
    memory: drawLoad, 'health-memory': drawHealthMemory, 'health-events': drawHealthMemory, 'health-processes': drawHealthProcesses, 'health-uptime': drawHealthUptime, 'health-restarts': drawHealthRestarts, 'health-pauses': drawHealthPauses, 'health-mutation': drawHealthMutation, lead: drawLead, undone: drawUndone, pm: drawPm, 'usd-day': drawUsdDay, 'usd-roles': drawUsdRoles, 'tokens-day': drawTokensDay, 'tokens-roles': drawTokensRoles,
    'tokens-cache': drawTokensCache, 'tokens-writes': drawTokensWrites, 'tokens-role-day': drawTokensRoleDay, 'tokens-biggest': drawTokensBiggest, 'tokens-none': drawTokensNone
  };
  function drawCards(ids, target, d) {
    var done = [];
    into = target;
    ids.forEach(function (id) {
      var f = DRAW[id];
      if (done.indexOf(f) < 0) { done.push(f); f(d); }
    });
  }
  function drawLobby(d) {
    var all = tileList(d), top = document.createElement('section'), under = document.createElement('div'), more = document.createElement('div');
    top.id = 'floor-lobby';
    lobby.hidden = false;
    lobby.appendChild(goBar());
    top.innerHTML = '<h2 class="plate"><span class="no">L</span>Lobby</h2>';
    top.appendChild(drawBoard(d));
    var title = document.createElement('div');
    title.className = 'panel-title';
    title.textContent = 'Instrument panel';
    top.appendChild(title);
    top.appendChild(drawDials(d));
    under.className = 'under';
    top.appendChild(under);
    lobby.appendChild(top);
    drawCards(Dials.LAYOUT.lobby, under, d);
    under.appendChild(drawNotices(d));
    more.className = 'tiles more';
    more.id = 'more-numbers';
    more.innerHTML = tilesHtml(all.filter(function (t) { return BOARD.indexOf(t[0]) < 0 && SKILLS.indexOf(t[0]) < 0; }));
    top.appendChild(more);
    Dials.FLOORS.forEach(function (f) {
      var g = floor(f.id, f.id === 'b' ? 'B' : f.id === 'h' ? 'H' : f.id, f.name);
      drawCards(Dials.LAYOUT[f.id], g, d);
      if (f.id === '2') {
        var skills = document.createElement('div');
        skills.className = 'tiles';
        skills.id = 'skills-used';
        skills.innerHTML = tilesHtml(all.filter(function (t) { return SKILLS.indexOf(t[0]) >= 0; }));
        g.parentNode.insertBefore(skills, g.nextSibling);
      }
    });
    lobby.appendChild(drawGuide(d));
  }
  function cacheGuide() {
    var z = Dials.ZONES.cache;
    return [{ title: z.title + ', for each role', reads: z.reads + ' Good looks like: ' + Dials.CACHE_GOOD, limits: Dials.limitsText('cache') }];
  }
  function drawGuide(d) {
    var g = document.createElement('section');
    g.id = 'dial-guide';
    g.className = 'card wide guide';
    g.dataset.infoId = 'card:dial-guide';
    g.innerHTML = '<header><h2>How to read the dials</h2><span class="head-tools">' + infoButton('card:dial-guide', 'How to read the dials') + '</span></header><p class="q">Each dial shows its number, and its zone as a word: Good, Watch or Act. The limits are one table in office/metrics-dials.js.</p><table class="data"><tr><th>Dial</th><th>What it reads</th><th>Good</th><th>Watch</th><th>Act</th></tr>' +
      Dials.dials(d, { cap: cap }).concat(cacheGuide()).map(function (x) { return '<tr><td>' + esc(x.title) + '</td><td class="what">' + esc(x.reads) + '</td><td>' + esc(x.limits.green) + '</td><td>' + esc(x.limits.amber) + '</td><td>' + esc(x.limits.red) + '</td></tr>'; }).join('') + '</table>';
    return g;
  }

  function draw() {
    closeInfo(false);
    grid.innerHTML = '';
    lobby.innerHTML = '';
    tiles.innerHTML = '';
    lobby.hidden = true;
    hideTip();
    if (!data) return;
    if (lobbyOn()) drawLobby(data);
    else {
      drawTiles(data);
      drawCards(['zero', 'improving', 'moves', 'wakes', 'traces', 'dora', 'red-weeks', 'merged', 'new-tickets', 'proposals', 'per-ticket', 'where', 'outcomes', 'stalls', 'relay-fixed', 'came-back', 'waits', 'rounds', 'findings', 'refused', 'leftovers', 'github', 'head-to-head', 'shadow', 'desks', 'cpu', 'lead', 'undone', 'pm', 'health-memory', 'health-events', 'health-processes', 'health-uptime', 'health-restarts', 'health-pauses', 'health-mutation', 'usd-day', 'usd-roles', 'tokens-day', 'tokens-roles', 'tokens-cache', 'tokens-writes', 'tokens-role-day', 'tokens-biggest', 'tokens-none'], grid, data);
    }
    document.body.dataset.drawn = range;
    document.body.dataset.look = lobbyOn() ? 'lobby' : 'plain';
  }

  function problem(text) { status.textContent = text || ''; status.hidden = !text; }
  var base = location.origin + '/channels/' + encodeURIComponent(channel || '') + '/metrics';
  function url(format) { return base + '?range=' + range + (format ? '&format=' + format : ''); }
  function loadCap() {
    return fetch(location.origin + '/channels/' + encodeURIComponent(channel || '') + '/settings').then(function (r) { return r.json(); }).then(function (r) {
      var s = (r.settings || []).filter(function (x) { return x.name === 'autopilotMerges'; })[0];
      cap = s ? Number(s.value) : null;
    }).catch(function () { cap = null; });
  }
  function loadCameBack() {
    return fetch(location.origin + '/channels/' + encodeURIComponent(channel || '') + '/jams?range=' + range).then(function (r) { return r.json(); }).then(function (r) {
      if (!r.ok) return null;
      return (r.jams || []).filter(function (j) { return j.cameBack === true; }).map(function (j) { return { label: r.kinds[j.kind] || j.kind, ticket: j.ticket, pr: j.pr, at: j.at }; }).sort(function (a, b) { return a.at < b.at ? 1 : -1; });
    }).catch(function () { return null; });
  }
  var reads = 0;
  function load() {
    document.querySelectorAll('[data-range]').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.range === range)); });
    delete document.body.dataset.drawn;
    var mine = ++reads;
    window.Loading.show(grid);
    loadCap().then(function () { return Promise.all([fetch(url()).then(function (r) { return r.json(); }), loadCameBack()]); }).catch(function () { return [{ ok: false, message: 'The relay did not answer. Start it with bun run office' }, null]; }).then(function (both) {
      if (mine !== reads) return;
      var r = both[0];
      window.Loading.hide(grid);
      if (!r.ok) { data = null; grid.innerHTML = ''; tiles.innerHTML = ''; lobby.innerHTML = ''; problem(String(r.message || 'The relay could not build the metrics.').replace(/\.$/, '') + '. Press a range button to try again, and if this stays, check the relay\'s log.'); return; }
      problem('');
      data = r;
      data.cameBack = both[1];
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
  document.addEventListener('metricslook', function () { if (data) draw(); });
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
    document.querySelectorAll('.controls .btn, .controls button').forEach(function (b) { if (!b.hasAttribute('data-page-theme')) b.toggleAttribute('disabled', true); });
  } else load();
})();
