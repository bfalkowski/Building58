// The start check of the backup's program (ticket 2254, part of 1944): with the Postgres store, pg_dump must run and must not be older
// than the server, or its dump is refused. check({ run, serverMajor }) answers { ok, line }: line is one plain sentence for the log, Health
// and Needs you when ok is false, null when ok. run(program, args) runs pg_dump --version; serverMajor() asks the server for its major
// version (SHOW server_version_num). A server that cannot be asked does not fail the check: the backup's own try says why then.
// majorOf(text) is the major version in a line pg_dump prints, or null.
import { execFile } from 'child_process';

type Done = { code: number; text: string };
type Run = typeof runIt;
type Options = { run?: Run; serverMajor?: () => Promise<number | null> };

const majorOf = (text: string): number | null => {
  const m = String(text).match(/(\d+)(?:\.\d+)*/);
  return m ? Number(m[1]) : null;
};

const runIt = (program: string, args: string[]) => new Promise<Done>((resolve) => {
  execFile(program, args, { env: { PATH: process.env.PATH || '', LANG: 'C' }, timeout: 15000 }, (e, out, err) => {
    resolve({ code: e ? (typeof (e as any).code === 'number' ? (e as any).code : 1) : 0, text: String(out || '') + String(err || '') + (e && !out && !err ? e.message : '') });
  });
});

async function check(options: Options = {}): Promise<{ ok: boolean; line: string | null }> {
  const done = await (options.run || runIt)('pg_dump', ['--version']);
  const have = done.code === 0 ? majorOf(done.text) : null;
  if (have === null) return { ok: false, line: 'No database backup can be made: pg_dump is missing or does not run. The image needs postgresql-client at the server\'s version.' };
  let want: number | null = null;
  try { want = options.serverMajor ? await options.serverMajor() : null; } catch (e) { want = null; }
  if (want !== null && have < want) return { ok: false, line: 'No database backup can be made: pg_dump is version ' + have + ', older than the server\'s ' + want + '. The image needs postgresql-client-' + want + '.' };
  return { ok: true, line: null };
}

export { check, majorOf };
