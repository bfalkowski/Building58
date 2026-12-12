// The look of the Metrics page, Lobby or Plain, shared by the Metrics page and Settings in the room page.
// Lobby is the start. The choice is kept in this browser under office.metricsLook, as Light or Dark is
// (shared/theme.js), and when storage is blocked it still holds until the page is closed. This script sets
// data-look on <html> before the first paint, so nothing flashes. Any button with data-metrics-look="lobby"
// or "plain" is a switch, and any <select> with data-metrics-look-select is the same choice. The pressed
// button or the chosen option is the look. Open tabs follow a choice made in another tab. A page can listen for
// the metricslook event on document to draw again.
(function () {
  'use strict';
  var KEY = 'office.metricsLook';
  var root = document.documentElement;
  var held = '';

  function valid(v) { return v === 'lobby' || v === 'plain'; }
  function stored() {
    try { var v = window.localStorage.getItem(KEY); return valid(v) ? v : ''; } catch (e) { return ''; }
  }
  function current() { return stored() || held || 'lobby'; }
  function show() {
    var on = root.getAttribute('data-look'), buttons = document.querySelectorAll('[data-metrics-look]'), menus = document.querySelectorAll('[data-metrics-look-select]'), i;
    for (i = 0; i < buttons.length; i++) buttons[i].setAttribute('aria-pressed', String(buttons[i].getAttribute('data-metrics-look') === on));
    for (i = 0; i < menus.length; i++) { var menu = menus[i]; if (menu instanceof HTMLSelectElement) menu.value = on; }
  }
  function apply(v) {
    var changed = root.getAttribute('data-look') !== v;
    root.setAttribute('data-look', v);
    show();
    if (changed) document.dispatchEvent(new CustomEvent('metricslook', { detail: v }));
  }
  function choose(v) {
    if (!valid(v)) return;
    try { window.localStorage.setItem(KEY, v); held = ''; } catch (e) { held = v; }
    apply(v);
  }

  root.setAttribute('data-look', current());
  document.addEventListener('DOMContentLoaded', show);
  document.addEventListener('click', function (e) {
    var b = e.target instanceof Element && e.target.closest('[data-metrics-look]');
    if (b) choose(b.getAttribute('data-metrics-look'));
  });
  document.addEventListener('change', function (e) {
    if (e.target instanceof HTMLSelectElement && e.target.hasAttribute('data-metrics-look-select')) choose(e.target.value);
  });
  window.addEventListener('storage', function (e) { if (e.key === KEY || e.key === null) apply(current()); });

  window.metricsLook = { current: current, choose: choose, key: KEY };
})();
