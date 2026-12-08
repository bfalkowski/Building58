// Keeps the relay running across a restart. `node relay/server.js` starts here, and runs the relay
// itself as a child. When the relay exits with RESTART (the Update button, relay/update.js), this
// starts it again from the files on disk, on the same port with the same key. Any other exit ends
// this too, and Ctrl+C or a stop reaches the relay through here, so it can save its sessions first.
//
// While RELAY_TERMINAL=1 it also starts the session host (relay/session-host.js), which runs the
// sessions, and names its socket to each relay it starts. A restart leaves the host and its sessions
// running. When this stops, it stops the host after the relay, and the sessions end. If the host
// stops by itself, the relay restarts, and this starts a new host first. A relay from before the host
// (no relay/session-host.js beside it) gets no host, and a rollback to one stops the host after the
// relay has stopped and saved its list, so that relay brings each session back once.
//
// While RELAY_ROLLBACK=1, it checks each relay it starts, and goes back to the last commit that
// passed when the relay fails on an Update's new code (relay/rollback.js). For that it reads the lines each relay
// prints, keeps the last ones for the ticket of a rollback (after the relay has stopped, it waits up to a second for what is left in the pipes), and passes them on to the terminal as before. A pipe is not a
// terminal, so it tells the relay when its own is one (RELAY_STDOUT_TTY), and the relay still shows its key there.
//
// With RELAY_EXIT_WITH_STDIN=1 it stops, as on SIGTERM, when its standard input closes. The test helper
// (relay/test/helpers.js) holds the other end, so a test file that is killed still ends its relay (T-263).
//
// Only the relay it starts gets the key. This takes the key out of its own environment, so the git it
// runs for a rollback and the session host never see it.
//
// It runs the relay on the runtime that relay/runtime.js names from RELAY_RUNTIME (Node, or Bun as a choice), asked
// once when it starts, so every relay it starts again, after Update or a rollback, runs on the same one. It passes
// its own Node to the relay as RELAY_NODE, so a relay on Bun starts what stays on Node with it. The session host
// it starts runs on Node either way.
//
// It loads once and runs until you stop the relay, so a change here needs a stop and start by hand.
// Keep it small.
'use strict';
const { spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const rollback = require('./rollback.js');
const sessionHost = require('./session-host.js');
const runtime = require('./runtime.js');

const RESTART = 75;

const drained = (s) => new Promise((r) => (s.readableEnded || s.destroyed ? r() : s.once('end', r).once('close', r)));

function supervise(file) {
  const env = Object.assign({}, process.env, { RELAY_WORKER: '1', RELAY_SUPERVISED: '1' });
  const relayOn = runtime.relayCommand(process.env);
  if (relayOn.note) console.error(relayOn.note);
  env.RELAY_NODE = runtime.nodeBin(process.env);
  if (!env.RELAY_KEY) { env.RELAY_KEY = crypto.randomBytes(12).toString('hex'); env.RELAY_KEY_RANDOM = '1'; }
  delete process.env.RELAY_KEY; delete process.env.RELAY_KEY_RANDOM;
  const guard = rollback.ON();
  if (guard && process.stdout.isTTY) env.RELAY_STDOUT_TTY = '1';
  if (guard) for (const out of [process.stdout, process.stderr]) out.on('error', () => {});
  let child = null, stopping = false, host = null;
  const hostGone = () => !host || host.child.exitCode !== null || host.child.signalCode !== null;
  const hostOnDisk = () => fs.existsSync(path.join(path.dirname(file), 'session-host.js'));
  const finish = (code) => { if (host) host.stop(() => process.exit(code)); else process.exit(code); };
  function run(newCode, again) {
    const commit = guard ? rollback.head() : null;
    if (env.RELAY_TERMINAL !== '1' || !hostOnDisk()) delete env.RELAY_HOST_SOCKET;
    else if (hostGone()) { host = sessionHost.launch(); env.RELAY_HOST_SOCKET = host.socket; }
    const me = child = spawn(relayOn.bin, [file].concat(process.argv.slice(2)), { env, stdio: guard ? ['inherit', 'pipe', 'pipe'] : 'inherit', detached: true });
    const log = rollback.tail();
    if (guard) for (const [from, to] of [[me.stdout, process.stdout], [me.stderr, process.stderr]]) { from.setEncoding('utf8'); from.on('data', (d) => { log.push(d); to.write(d); }); }
    let checking = guard, back = null;
    function failed(why) {
      checking = false;
      const p = rollback.plan({ newCode, again, good: rollback.read().commit, head: commit, dirty: rollback.changed() });
      console.error('\nThe relay on ' + String(commit).slice(0, 7) + ' failed its check: ' + why + '.' + (p.rollback ? '' : ' ' + p.why));
      if (!p.rollback) return;
      const good = rollback.read().commit;
      back = async () => {
        try { await rollback.checkoutAndInstall(good, commit, why, undefined, log.lines()); } catch (e) {
          if (!e.moved) {
            console.error('Could not check out ' + good.slice(0, 7) + ', so the folder is as it was: ' + e.message + '. Starting the relay again on ' + String(commit).slice(0, 7) + '.');
            run(false, true); return;
          }
          console.error('The folder is on ' + good.slice(0, 7) + ', but its packages do not match: ' + e.message + ' Run npm ci in the relay\'s folder.');
        }
        if (stopping) { finish(0); return; }
        console.error('Rolled back to ' + good.slice(0, 7) + ', the last commit that passed. Starting the relay again.');
        if (hostOnDisk() || hostGone()) { run(false, true); return; }
        console.error(good.slice(0, 7) + ' has no session host, so its relay would start each session a second time. Stopping the host first, which ends the sessions, and that relay brings them back.');
        host.stop(() => { if (stopping) finish(0); else run(false, true); });
      };
      if (me.exitCode === null && me.signalCode === null) { me.kill('SIGTERM'); setTimeout(() => { if (me.exitCode === null && me.signalCode === null) me.kill('SIGKILL'); }, 10000).unref(); }
    }
    if (guard) {
      rollback.check({ port: env.PORT || 8787, key: env.RELAY_KEY, alive: () => me.exitCode === null && me.signalCode === null }).then((r) => {
        if (!checking || me !== child || stopping) return;
        if (r.ok) { checking = false; if (commit) rollback.passed(commit); console.log('The relay on ' + String(commit).slice(0, 7) + ' passed its check.'); return; }
        failed(r.why);
      });
    }
    me.on('exit', async (code, signal) => {
      if (guard) await Promise.race([Promise.all([me.stdout, me.stderr].map(drained)), new Promise((r) => setTimeout(r, 1000))]);
      if (back && !stopping) { const go = back; back = null; go(); return; }
      if (code === RESTART && !stopping) { console.log('Starting the relay again.'); run(true, false); return; }
      if (checking && !stopping) {
        failed('it stopped' + (code !== null ? ' with exit code ' + code : ' on ' + signal));
        if (back) { const go = back; back = null; go(); return; }
      }
      if (!stopping) {
        console.error('\nThe relay stopped' + (code !== null ? ' with exit code ' + code : ' on ' + signal) + '. The lines above say why.');
        console.error('Its sessions are saved. Start it again (npm run office, or node relay/server.js) and they all come back.');
      }
      finish(code === null ? (signal === 'SIGTERM' || signal === 'SIGINT' ? 0 : 1) : code);
    });
  }
  const stop = () => { stopping = true; if (child && child.exitCode === null) child.kill('SIGTERM'); };
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, stop);
  if (env.RELAY_EXIT_WITH_STDIN === '1') { delete env.RELAY_EXIT_WITH_STDIN; process.stdin.on('end', stop).on('error', stop).resume(); }
  run(false, false);
}

module.exports = { supervise, RESTART };
