// Wrong relay keys, counted by the address they come from. A web page the person visits can send requests to
// the relay on localhost with ?key=<guess>, so after 10 wrong keys from one address within a minute, every
// request from that address that carries a key gets 429 for a minute, the right key too: if the right key got
// through, the 429 would only tell the guesser which guesses were wrong. Sessions send their own token, not the
// key, so they are not held. While a page guesses, the person's own page on this computer is held with it.
const LIMIT = 10, WINDOW_MS = 60000, HOLD_MS = 60000;

function guesses(now = Date.now) {
  const seen = new Map();
  const heldFor = (who) => {
    const s = seen.get(who);
    return s && s.until > now() ? Math.ceil((s.until - now()) / 1000) : 0;
  };
  const miss = (who) => {
    const t = now();
    const s = seen.get(who) || { misses: [], until: 0 };
    s.misses = s.misses.filter((at) => at > t - WINDOW_MS).concat(t);
    if (s.misses.length >= LIMIT) { s.until = t + HOLD_MS; s.misses = []; }
    seen.set(who, s);
    if (seen.size > 1000) for (const [k, v] of seen) if (v.until <= t && !v.misses.some((at) => at > t - WINDOW_MS)) seen.delete(k);
  };
  return { heldFor, miss };
}

export { guesses, LIMIT, WINDOW_MS, HOLD_MS };
