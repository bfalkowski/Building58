// Records a reviewer bench run as the last one, so the Needs you item that says a bench run is due goes away (relay/bench-versions.ts).
//
//   bun relay/bench-record.ts --model sonnet --claude 2.1.330 --result 'v3 held-out catch 80%, false block 10%, weighted 0.72'
//
// --model is the model the reviewers ran on during the bench, "default" when the Reviewers: model setting is empty, and --claude is the
// Claude Code version. The line on Needs you has both filled in. Run it in the room's environment, so it writes the room's state folder.
import { record } from './bench-versions.ts';

const args = process.argv.slice(2);
const get = (name) => { const i = args.indexOf('--' + name); return i >= 0 ? args[i + 1] : undefined; };
try {
  const r = record({ model: get('model'), claude: get('claude'), result: get('result') }, Date.now());
  console.log('Recorded the bench run on ' + r.model + ' and Claude Code ' + r.claude + '.');
} catch (e) {
  console.error(e.message + ' Usage: bun relay/bench-record.ts --model <model> --claude <version> --result <text>');
  process.exit(1);
}
