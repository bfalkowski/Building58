// Loading, the one piece every panel uses until its first data arrives. Loading.show(anchor) puts a small
// spinner and the word "Loading" (the .loading class in office/tokens.css) just before the element that will
// hold the data, and Loading.hide(anchor) takes it away. Both can be called again and again. A panel calls
// show when its page starts and hide in the code that handles its first data event or its first failure,
// never from a timer. Loading.fail(anchor, words) is for a first load that fails: it takes Loading away and puts the
// words (a .loading-failed line, role alert) in its place, with what to do, and can be called again with new words.
// Loading.hide(anchor) takes the failure line away too, so the first data after a failure clears it.
window.Loading = (() => {
  const shown = new WeakMap(), failed = new WeakMap();
  function hide(anchor) {
    const bad = anchor && failed.get(anchor);
    if (bad) { bad.remove(); failed.delete(anchor); }
    const p = anchor && shown.get(anchor);
    if (!p) return;
    p.remove();
    shown.delete(anchor);
  }
  return {
    hide,
    show(anchor) {
      if (!anchor || shown.has(anchor)) return;
      const p = document.createElement('p');
      p.className = 'loading'; p.setAttribute('role', 'status');
      const spin = document.createElement('span');
      spin.className = 'spinner'; spin.setAttribute('aria-hidden', 'true');
      p.append(spin, 'Loading');
      anchor.before(p);
      shown.set(anchor, p);
    },
    fail(anchor, words) {
      if (!anchor) return;
      hide(anchor);
      let p = failed.get(anchor);
      if (!p) {
        p = document.createElement('p');
        p.className = 'loading-failed'; p.setAttribute('role', 'alert');
        anchor.before(p);
        failed.set(anchor, p);
      }
      p.textContent = words;
    }
  };
})();
