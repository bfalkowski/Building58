// A store whose list takes a moment, as a tracker across a network does, so two calls on one
// ticket overlap and a check that reads before another call writes can be caught.
// SLOW_STORE_UPDATE_MS makes each update wait that long too, so a write still on its way can be caught.
// Each such update prints SETTLED slow-store:update:<ticket id> as it starts to wait, so a test knows the write is on its way.
import * as memory from './memory-store.ts';
import { settled } from '../settled.ts';
const wait = (ms) => new Promise<any>((done) => setTimeout(done, ms));
function open() {
  const s = memory.open();
  const updateMs = Number(process.env.SLOW_STORE_UPDATE_MS) || 0;
  return { ...s, name: 'slow',
    async list(p) { await wait(150); return s.list(p); },
    async update(...args) { if (updateMs) { settled('slow-store:update:' + args[1]); await wait(updateMs); } return (s.update as Function)(...args); } };
}
export { open };
