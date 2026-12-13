// A store that stands for one off this computer, such as GitHub issues: the memory store without local.
import * as memory from './memory-store.ts';
function open() { const s = memory.open(); return { ...s, name: 'remote', local: false }; }
export { open };
