// Runs the supervisor on the folder named in HANDOFF_DIR, for relay/test/supervisor-handoff.test.ts.
import path from 'path';
import { supervise } from '../supervisor.ts';

supervise(path.join(process.env.HANDOFF_DIR, 'server.ts'));
