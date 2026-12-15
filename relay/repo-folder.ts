// The folder of the repo the room works on: RELAY_REPO, or the folder the relay runs in. The Lead and the
// standing PM start there, except that a Lead whose folder is the relay's own folder starts in a folder of its
// own instead (relay/seat-folder.ts outside). The manager has a folder of its own too (relay/manager-seat.ts).
import path from 'path';

const repoFolder = () => (process.env.RELAY_REPO ? path.resolve(process.env.RELAY_REPO) : process.cwd());

export { repoFolder };
