// Writes shared/page-ids.d.ts: each id an element has in the room's pages (office/*.html), with the element's
// type, so the type check knows that document.getElementById('ticket-title') is an input. shared/globals.d.ts
// gives getElementById an overload for these ids. An id that two pages give to different tags gets both types.
// relay/test/page-ids.test.ts fails when the file is out of date: run bun relay/page-ids.ts after a page's
// ids change.
//
//   build()   the text of shared/page-ids.d.ts, from the pages as they are now
import fs from 'fs';
import path from 'path';

const ROOT = path.join(import.meta.dirname, '..');
const OUT = path.join(ROOT, 'shared', 'page-ids.d.ts');
const HEADER = '// Made by relay/page-ids.ts from the ids in office/*.html. Do not change it by hand: run bun relay/page-ids.ts.\n';

function idsIn(html: string): [string, string][] {
  return [...html.matchAll(/<([a-z][a-z0-9-]*)\b[^>]*?\sid="([^"]+)"/g)].map((m) => [m[2], m[1]]);
}

function build(): string {
  const pages = fs.readdirSync(path.join(ROOT, 'office')).filter((f) => f.endsWith('.html')).sort();
  const tags = new Map<string, Set<string>>();
  for (const page of pages) {
    for (const [id, tag] of idsIn(fs.readFileSync(path.join(ROOT, 'office', page), 'utf8'))) {
      if (!tags.has(id)) tags.set(id, new Set());
      tags.get(id).add(tag);
    }
  }
  const lines = [...tags.keys()].sort().map((id) => '  ' + JSON.stringify(id) + ': ' + [...tags.get(id)].sort().map((t) => "HTMLElementTagNameMap['" + t + "']").join(' | ') + ';');
  return HEADER + '\ninterface PageIds {\n' + lines.join('\n') + '\n}\n';
}

if (import.meta.main) {
  fs.writeFileSync(OUT, build());
  console.log('Wrote ' + path.relative(ROOT, OUT));
}

export { build, idsIn, OUT };
