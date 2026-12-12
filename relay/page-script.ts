// The office page's scripts (office/*.js) are plain browser scripts: the page loads each with a script tag,
// and each one sets one name on window, such as window.OfficeReviews. Some of them hold rules the relay and
// the tests use too (office/reviews.js, office/board-model.js). pageScript runs such a script's text the way
// the page does, with a window of its own, and returns the one name it set. It runs in this realm, so its
// arrays and objects are this realm's, and assert.deepStrictEqual compares them as it compares any other.
// A script runs once; later calls get the same value, as a module does.
//
//   pageScript('reviews.js')    the value office/reviews.js sets on window
//   pageScriptAt(file)          the same for a script at a full path, such as a world's roster (relay/worker.ts)
//
// A script that sets no name, or more than one, is refused: then there is no one value to return.
import fs from 'fs';
import path from 'path';

const OFFICE = path.join(import.meta.dirname, '..', 'office');
const loaded = new Map<string, any>();

function run(text: string, file: string): any {
  const win: Record<string, any> = {};
  new Function('window', text)(win);
  const names = Object.keys(win);
  if (names.length !== 1) throw new Error(file + ' set ' + (names.length ? names.length + ' names on window (' + names.join(', ') + ')' : 'no name on window') + ', not one');
  return win[names[0]];
}

function pageScriptAt(file: string): any {
  if (!loaded.has(file)) loaded.set(file, run(fs.readFileSync(file, 'utf8'), path.relative(path.join(OFFICE, '..'), file)));
  return loaded.get(file);
}

const pageScript = (file: string): any => pageScriptAt(path.join(OFFICE, file));

export { pageScript, pageScriptAt, run };
