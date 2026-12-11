// A store that stands for one off this computer, such as GitHub issues: the memory store without local.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const memory = require('./memory-store.ts');
function open() { const s = memory.open(); return { ...s, name: 'remote', local: false }; }
export { open };
