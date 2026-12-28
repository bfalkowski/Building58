// The mark of a restart the relay asks for (Update, or a lost session host), for a pod's liveness check (deploy/k8s, ticket 1962).
// Before the relay exits with RESTART, set() writes the time to update-restart in the state folder (RELAY_UPDATE_MARK_FILE names
// another file). The relay is down for a moment then, and a rollback to the last good commit can take a minute or two more. The
// liveness probe in deploy/k8s/values.yaml (room.livenessCommand) reads the same file: while it is younger than
// RELAY_UPDATE_MARK_SECONDS (300 by default) a failed /health does not fail the probe, so the pod is not restarted in the middle of an
// Update. After that window a relay that still does not answer fails the probe as before. The file is plain text on the disk, not in the
// store, because the probe cannot read PostgreSQL. A failure to write it is logged by the caller and never stops the restart.
import fs from 'fs';
import * as state from './state.ts';

const FILE = () => state.file('update-restart', 'RELAY_UPDATE_MARK_FILE');

function set(now = Date.now()): string | null {
  try { fs.writeFileSync(FILE(), String(now) + '\n'); return null; } catch (e) { return e.message; }
}

export { set, FILE };
