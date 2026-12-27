// The ladder's loop (ticket 1970, part 3 of 3 of the work table, epic 1931): it reads the rows of the work table (relay/waits.ts) that are due and
// asks the ladder what to do. tick() takes each row whose look again time has come and handles it once: waits.looked counts the look and sets the next
// look again time, so a second tick before that time leaves the row alone, and a row that is not due is never touched.
// In this part the ladder does only what the code does today, and no step is new:
//   a task row     the mechanic looks at that one task (relay/mechanic.ts lookTask): the mechanic rows, and the way back of ticket 1902 for a task
//                  with no PR that was handed over because nothing moved. The mechanic keeps what it did by PR, head and cause, so a second look repeats nothing.
//   any other row  nothing to act on yet: the place that made it wait ends the wait (relay/waits.ts lists each), so the row is only looked at again later.
// A task the mechanic could not look at (the mechanic is off, gh is paused, or its own tick is looking) is not counted, so the row is due again on the next pass.
// A row that was put again while the look ran (its look again time changed) is not counted either. The loop runs every 5 seconds, or RELAY_LADDER_TICK_MS (for tests): a pass reads memory and acts only on a due row.
// begin({ log }) starts it. The tests give act, the one place that touches a task, and a clock (waits.setClock), so no sleep is needed.
import * as waits from './waits.ts';
import { realClock } from './clock.ts';
import { settled } from './settled.ts';
import type { Row } from './waits.ts';

const noAct = async (row: Row): Promise<boolean> => !!row;
const noLog = (text: string): void => { void text; };
type Act = typeof noAct;
type Log = typeof noLog;
let act: Act | null = null;
let log: Log = noLog;
let running = false;

async function handle(row: Row, doIt: Act): Promise<boolean> {
  if (row.item.kind !== 'task') return !!waits.looked(row);
  let did = true;
  try { did = await doIt(row); } catch (e) { log('Ladder: could not look at ' + row.item.kind + ' ' + row.item.id + ': ' + e.message); did = false; }
  return did ? !!waits.looked(row) : false;
}
async function tick(at?: number): Promise<number> {
  if (running) return 0;
  running = true;
  let handled = 0;
  try {
    const doIt = act || (await realAct());
    for (const row of waits.due(at)) if (await handle(row, doIt)) handled++;
  } finally { running = false; settled('tick:ladder'); }
  return handled;
}
async function realAct(): Promise<Act> {
  const tasks = await import('./tasks.ts');
  const mechanic = await import('./mechanic.ts');
  return async (row) => {
    const task = tasks.list(row.channel).find((t) => t.id === row.item.id);
    return task ? mechanic.lookTask(row.channel, task) : true;
  };
}
function setAct(fn: Act | null): void { act = fn; }
function begin(ctx: { log: Log }): void {
  log = ctx.log;
  realClock.setInterval(() => { tick().catch((e) => log('Ladder: ' + e.message)); }, Number(process.env.RELAY_LADDER_TICK_MS) || 5000).unref();
}

export { begin, tick, setAct };
