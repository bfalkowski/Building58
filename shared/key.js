// The relay key for the room page. It lives in this page's localStorage, which only pages on this
// address (host and port) can read. It is not in a cookie: a browser sends a cookie for localhost to
// every port on localhost, so any server a session starts there could read the key.
// The first load brings the key in the address (?key=). This script moves it to storage and takes it
// out of the address. Then every fetch to this relay sends it as Authorization: Bearer, and
// window.RelayStream reads an event stream with fetch, since EventSource cannot send a header.
// RelayStream has what the pages use of EventSource: addEventListener for named events and 'error',
// close(), and readyState (CLOSED once it is closed, or when the relay answers with anything but 200,
// such as 404 for a session that is gone). After a dropped connection it connects again, after the
// relay's retry: time.
// It loads before the page's other scripts. It is the only page script that reads key from the address.
(function () {
  'use strict';
  const NAME = 'relay.key';
  let held = '';
  const params = new URLSearchParams(location.search);
  if (params.has('key')) {
    try { localStorage.setItem(NAME, params.get('key') || ''); } catch (e) { console.warn('The page cannot keep the relay key, so it reaches the relay only while this tab lives: ' + e.message); held = params.get('key') || ''; }
    params.delete('key');
    const q = params.toString();
    history.replaceState(history.state, '', location.pathname + (q ? '?' + q : '') + location.hash);
  }
  const key = () => { try { return localStorage.getItem(NAME) || held; } catch (e) { return held; } };
  const own = (u) => { try { return new URL(u, location.href).origin === location.origin; } catch (e) { return false; } };
  const send = window.fetch.bind(window);
  window.fetch = function (input, init) {
    const k = key();
    if (!k || !own(input instanceof Request ? input.url : String(input))) return send(input, init);
    const headers = new Headers((init && init.headers) || (input instanceof Request ? input.headers : undefined));
    if (!headers.has('Authorization')) headers.set('Authorization', 'Bearer ' + k);
    return send(input, Object.assign({}, init, { headers }));
  };
  window.relayKey = { forget() { held = ''; try { localStorage.removeItem(NAME); return true; } catch (e) { return false; } } };

  class RelayStream extends EventTarget {
    constructor(url) { super(); this.url = url; this.readyState = 0; this.retry = 2000; this.ctl = null; this.open(); }
    close() { this.readyState = RelayStream.CLOSED; if (this.ctl) this.ctl.abort(); }
    async open() {
      this.ctl = new AbortController();
      try {
        const r = await window.fetch(this.url, { headers: { Accept: 'text/event-stream' }, cache: 'no-store', signal: this.ctl.signal });
        if (r.status !== 200 || !r.body) { this.readyState = RelayStream.CLOSED; this.dispatchEvent(new Event('error')); return; }
        this.readyState = 1;
        const reader = r.body.getReader(), text = new TextDecoder();
        let buf = '';
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += text.decode(value, { stream: true });
          let cut;
          while ((cut = buf.search(/\r?\n\r?\n/)) >= 0) {
            const block = buf.slice(0, cut); buf = buf.slice(cut).replace(/^\r?\n\r?\n/, '');
            this.take(block);
          }
        }
      } catch (e) { this.lastError = e; }
      if (this.readyState === RelayStream.CLOSED) return;
      this.readyState = 0;
      this.dispatchEvent(new Event('error'));
      setTimeout(() => { if (this.readyState !== RelayStream.CLOSED) this.open(); }, this.retry);
    }
    take(block) {
      let type = 'message'; const data = [];
      for (const line of block.split(/\r?\n/)) {
        const i = line.indexOf(':');
        if (i === 0) continue;
        const field = i < 0 ? line : line.slice(0, i), value = i < 0 ? '' : line.slice(i + 1).replace(/^ /, '');
        if (field === 'event') type = value;
        else if (field === 'data') data.push(value);
        else if (field === 'retry' && /^\d+$/.test(value)) this.retry = Number(value);
      }
      if (data.length && this.readyState !== RelayStream.CLOSED) this.dispatchEvent(new MessageEvent(type, { data: data.join('\n') }));
    }
  }
  RelayStream.CLOSED = 2;
  window.RelayStream = RelayStream;
})();
