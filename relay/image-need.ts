// The image the code needs (ticket 2254): the relay updates its code from git but never its image, so merged code can call a program the
// image lacks (pg_dump, for the daily backup). docker/image-needs.json on main holds { version, reason }: the smallest image version
// the code needs, and why. The image says its own version in IMAGE_VERSION (the Dockerfile); an image that says none is version 0.
// needsOf() gives [{ id, line }] for Needs you (relay/needs-you-plan.ts, input image, kind image-old): one item, "Pull a new image", with the reason,
// while the running image is older. A room outside a container (RELAY_IN_CONTAINER not 1) is not asked, and a file that cannot be read says nothing.
// To raise the need, change the file and the Dockerfile's IMAGE_VERSION in the same pull request (relay/test/image-need.test.ts checks they agree).
import fs from 'fs';
import path from 'path';

type Io = { env: Record<string, string | undefined>; read: () => string | null };

const FILE = path.join(import.meta.dirname, '..', 'docker', 'image-needs.json');
const real: Io = { env: process.env, read: () => { try { return fs.readFileSync(FILE, 'utf8'); } catch { return null; } } };

function needsOf(io: Io = real): { id: string; line: string }[] {
  if (io.env.RELAY_IN_CONTAINER !== '1') return [];
  const text = io.read();
  if (text === null) return [];
  let need: { version?: unknown; reason?: unknown };
  try { need = JSON.parse(text); } catch { return []; }
  const wanted = Number(need.version);
  if (!Number.isInteger(wanted) || wanted < 1) return [];
  const have = Number.parseInt(String(io.env.IMAGE_VERSION || '0'), 10) || 0;
  if (have >= wanted) return [];
  const reason = typeof need.reason === 'string' ? need.reason.trim() : 'the code needs a program the image lacks';
  return [{ id: 'image-old|' + wanted, line: 'Pull a new image: the running image is version ' + have + ' and the code needs ' + wanted + ', because ' + reason + '.' }];
}

export { needsOf };
