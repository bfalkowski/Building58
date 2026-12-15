// Loading, the one piece every panel uses until its first data arrives. Loading.show(anchor) puts a small
// spinner and the word "Loading" (the .loading class in office/tokens.css) just before the element that will
// hold the data, and Loading.hide(anchor) takes it away. Both can be called again and again. A panel calls
// show when its page starts and hide in the code that handles its first data event or its first failure,
// never from a timer. A panel whose first load fails says so in its own words, and hides Loading too.
window.Loading = (() => {
  const shown = new WeakMap();
  return {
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
    hide(anchor) {
      const p = anchor && shown.get(anchor);
      if (!p) return;
      p.remove();
      shown.delete(anchor);
    }
  };
})();
