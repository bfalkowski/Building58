// The folder of the repo the room works on: RELAY_REPO, or the folder the relay runs in. The Lead and the
// standing PM start there. The manager does not: it files tickets about the room itself, so it stays in the
// relay's own root (relay/manager-seat.ts).
import path from 'path';

const repoFolder = () => (process.env.RELAY_REPO ? path.resolve(process.env.RELAY_REPO) : process.cwd());

export { repoFolder };
