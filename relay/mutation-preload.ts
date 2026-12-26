// Loaded with bun test --preload by relay/mutation.ts (ticket 1413). It swaps one span of one file's source for the
// text in the environment, so a test runs against a wrong version of the code and no file on disk changes.
//   MUTANT_FILE    absolute path of the file to change (unset: the file loads as it is, the positive control)
//   MUTANT_START   offset in the source where the wrong text starts
//   MUTANT_END     offset where the original text it replaces ends
//   MUTANT_TEXT    the wrong text
import fs from 'fs';
import path from 'path';

const file = process.env.MUTANT_FILE;
if (file) {
  const start = Number(process.env.MUTANT_START), end = Number(process.env.MUTANT_END), text = process.env.MUTANT_TEXT || '';
  const name = path.basename(file).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  (globalThis as any).Bun.plugin({
    name: 'mutant',
    setup(build: any) {
      build.onLoad({ filter: new RegExp(name + '$') }, (args: any) => {
        const source = fs.readFileSync(args.path, 'utf8');
        const same = fs.realpathSync(args.path) === fs.realpathSync(file);
        return { contents: same ? source.slice(0, start) + text + source.slice(end) : source, loader: 'ts' };
      });
    },
  });
}
