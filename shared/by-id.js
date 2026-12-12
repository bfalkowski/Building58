// byId is document.getElementById. The type check gives it the element's own type for an id the pages have
// (shared/page-ids.d.ts, shared/globals.d.ts), such as HTMLInputElement for an input. The page's scripts take
// it as const $ = window.byId, so this script loads before them.
window.byId = (id) => document.getElementById(id);
