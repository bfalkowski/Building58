// pollEvery(fn, ms) is setInterval for the page's relay polls. A tick that lands while the tab is hidden
// does nothing, so a hidden tab sends no requests. When the tab shows again, visibilitychange runs fn
// once at once, so the page is current without waiting for the next tick. It returns the timer id.
// It loads before the scripts that poll (office/index.html, office/board.html).
window.pollEvery = (fn, ms) => {
  const tick = () => { if (!document.hidden) fn(); };
  document.addEventListener('visibilitychange', tick);
  return setInterval(tick, ms);
};
