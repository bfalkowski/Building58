// Which holiday the room decorates for, from a date. Plain functions with no network call, so the
// tests can run them. Also loaded by relay/test/holidays.test.ts with pageScript (relay/page-script.ts).
//
// Each holiday's decorations show from 14 days before it until the day after it. New Year's runs
// from Dec 26 to Jan 1 instead, so it follows Christmas, and Christmas ends on Dec 25. On any other
// day there are no decorations. The dates are the browser's local calendar days.
//
// shown(date, on, preview, always) says what the room shows. A preview wins, then the switch: with it
// off nothing shows. An edition that keeps a holiday up all year (`always`, from office/figures.js
// decorations()) shows that holiday whatever the date, and otherwise the date's holiday shows.
(function () {
  'use strict';
  const HOLIDAYS = [
    { key: 'newyear', name: 'New Year\'s' },
    { key: 'easter', name: 'Easter' },
    { key: 'july4', name: 'the Fourth of July' },
    { key: 'halloween', name: 'Halloween' },
    { key: 'thanksgiving', name: 'Thanksgiving' },
    { key: 'christmas', name: 'Christmas' }
  ];
  const KEYS = HOLIDAYS.map((h) => h.key);
  const DAY = 86400000;
  const dayNum = (y, m, d) => Math.round(Date.UTC(y, m - 1, d) / DAY);
  const ymd = (n) => { const t = new Date(n * DAY); return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() }; };

  function easter(y) {
    const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4;
    const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
    const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
    const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
    return { y, m: month, d: day };
  }
  function thanksgiving(y) {
    const THURSDAY = 4, first = new Date(Date.UTC(y, 10, 1)).getUTCDay();
    return { y, m: 11, d: 1 + ((THURSDAY - first + 7) % 7) + 21 };
  }
  function dayOf(key, y) {
    switch (key) {
      case 'newyear': return { y, m: 1, d: 1 };
      case 'easter': return easter(y);
      case 'july4': return { y, m: 7, d: 4 };
      case 'halloween': return { y, m: 10, d: 31 };
      case 'thanksgiving': return thanksgiving(y);
      case 'christmas': return { y, m: 12, d: 25 };
      default: return null;
    }
  }
  function windowOf(key, y) {
    const h = dayOf(key, y), n = dayNum(h.y, h.m, h.d);
    if (key === 'newyear') return { from: dayNum(y - 1, 12, 26), to: n };
    if (key === 'christmas') return { from: n - 14, to: n };
    return { from: n - 14, to: n + 1 };
  }
  const pad = (n) => String(n).padStart(2, '0');
  const iso = (o) => o.y + '-' + pad(o.m) + '-' + pad(o.d);

  function holidayOn(date) {
    const t = date instanceof Date ? { y: date.getFullYear(), m: date.getMonth() + 1, d: date.getDate() } : date;
    const today = dayNum(t.y, t.m, t.d);
    let best = null;
    for (const y of [t.y, t.y + 1]) {
      for (const h of HOLIDAYS) {
        const w = windowOf(h.key, y);
        if (w.to < today || (best && w.to >= best.w.to)) continue;
        best = { h, y, w };
      }
    }
    const day = dayOf(best.h.key, best.y);
    return { key: best.h.key, name: best.h.name, day: iso(day), year: best.y, showing: today >= best.w.from, from: iso(ymd(best.w.from)), to: iso(ymd(best.w.to)) };
  }
  function shown(date, on, preview, always) {
    if (KEYS.includes(preview)) {
      const now = holidayOn(date), y = now.key === preview ? now.year : (date instanceof Date ? date.getFullYear() : date.y) + (preview === 'newyear' ? 1 : 0);
      const h = HOLIDAYS.find((x) => x.key === preview);
      return { key: preview, name: h.name, year: y, preview: true };
    }
    if (!on) return null;
    if (KEYS.includes(always)) return { key: always, name: HOLIDAYS.find((x) => x.key === always).name, year: date instanceof Date ? date.getFullYear() : date.y, preview: false };
    const h = holidayOn(date);
    return h.showing ? { key: h.key, name: h.name, year: h.year, preview: false } : null;
  }
  const api = { HOLIDAYS, KEYS, easter, thanksgiving, dayOf, holidayOn, shown };
  window.OfficeHolidays = api;
})();
