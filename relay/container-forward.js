// The start script of an image up to v0.9.x (docker/start.sh) runs bun relay/container-forward.js in the folder
// Update moves forward, so after an Update to code where that file is .ts, a container restart would find
// nothing to run. This file runs the .ts one. Delete it once no room runs an image older than v0.10.0.
'use strict';
require('./container-forward.ts');
