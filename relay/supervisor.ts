// Keeps the relay running across a restart. `bun relay/server.ts` starts here, and runs the relay
// itself as a child. When the relay exits with RESTART (the Update button, relay/update.ts), this
// starts it again from the files on disk, on the same port with the same key. Any other exit ends
// this too, and Ctrl+C or a stop reaches the relay through here, so it can save its sessions first.
//
// While RELAY_TERMINAL=1 it also starts the session host (relay/session-host.ts), which runs the
// sessions, and names its socket to each relay it starts. A restart leaves the host and its sessions
// running. When this stops, it stops the host after the relay, and the sessions end. If the host
// stops by itself, the relay restarts, and this starts a new host first. A relay from before the host
// (no relay/session-host.ts beside it) gets no host, and a rollback to one stops the host after the
// relay has stopped and saved its list, so that relay brings each session back once.
//
// When Update restarts the relay and the code of the session host changed on disk (relay/session-host.ts, jobs.ts,
// session-user.ts or pty-holder.py), this asks the host to hand its sessions to a new host before it starts the relay
// (host.handoff in relay/session-host.ts), so no session ends. It keeps a watch connection to the new host, which ends
// when this stops, as the old host's stdin does. It names the new socket to the relay, and says in RELAY_HOST_HANDOFF
// how it went: capable (this supervisor can hand over, nothing changed yet), ok, or failed. On a failure it logs why,
// the host and every session go on as they were, and Update asks for a stop and start once, as it did (relay/loaded-once.ts).
//
// A relay that fails its check and printed "Could not reach the session host" did not fail on its code: the host is the fault,
// so this stops that host, starts a new one and starts the relay again once, with no rollback. A second failure rolls back as usual.
//
// While RELAY_ROLLBACK=1, it checks each relay it starts, and goes back to the last commit that
// passed when the relay fails on an Update's new code (relay/rollback.ts). For that it reads the lines each relay
// prints, keeps the last ones for the ticket of a rollback (after the relay has stopped, it waits up to a second for what is left in the pipes), and passes them on to the terminal as before. A pipe is not a
// terminal, so it tells the relay when its own is one (RELAY_STDOUT_TTY), and the relay still shows its key there.
//
// With RELAY_EXIT_WITH_STDIN=1 it stops, as on SIGTERM, when its standard input closes. The test helper
// (relay/test/helpers.ts) holds the other end, so a test file that is killed still ends its relay (T-263).
//
// Only the relay it starts gets the key. This takes the key out of its own environment, so the git it
// runs for a rollback and the session host never see it.
//
// It runs on Bun (relay/server.ts stops on Node), and starts the relay and the session host on the same Bun.
// The relay and the session host moved from .js to .ts, so it starts whichever of the two names the folder has:
// a rollback to a commit from before the move still finds its relay.
//
// In the container it holds the relay's capabilities (docker/start.sh). When the code on disk is from before the
// session user, as after a rollback, it starts that relay and its session host with none (relay/session-user.ts).
//
// It loads once and runs until you stop the relay, so a change here needs a stop and start by hand: only the
// session host is handed over, not this file. Keep it small.
import type { Writable } from 'node:stream';
import { spawn } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import * as rollback from './rollback.ts';
import * as sessionHost from './session-host.ts';
import * as sessionUser from './session-user.ts';

const RESTART = 75;

const drained = (s) => new Promise<void>((r) => (s.readableEnded || s.destroyed ? r() : s.once('end', r).once('close', r)));

const onDisk = (f) => [f, f.replace(/\.ts$/, '.js'), f.replace(/\.js$/, '.ts')].find((x) => fs.existsSync(x)) || f;
function supervise(file) {
  const env = Object.assign({}, process.env, { RELAY_WORKER: '1', RELAY_SUPERVISED: '1' });
  if (!env.RELAY_KEY) { env.RELAY_KEY = crypto.randomBytes(12).toString('hex'); env.RELAY_KEY_RANDOM = '1'; }
  delete process.env.RELAY_KEY; delete process.env.RELAY_KEY_RANDOM;
  const guard = rollback.ON();
  if (guard && process.stdout.isTTY) env.RELAY_STDOUT_TTY = '1';
  if (guard) for (const out of [process.stdout, process.stderr]) out.on('error', () => {});
  let child = null, stopping = false, host = null, loaded = null, handoff = 'capable', hostRetried = false;
  const hostGone = () => !host || host.gone();
  const hostOnDisk = () => ['session-host.ts', 'session-host.js'].some((n) => fs.existsSync(path.join(path.dirname(file), n)));
  const finish = (code) => { if (host) host.stop(() => process.exit(code)); else process.exit(code); };
  async function handOver() {
    if (hostGone() || !env.RELAY_HOST_SOCKET || !hostOnDisk() || sessionHost.codeOnDisk(path.dirname(file)) === loaded) return;
    const r = await host.handoff();
    if (r.ok) {
      loaded = sessionHost.codeOnDisk(path.dirname(file)); handoff = 'ok'; env.RELAY_HOST_SOCKET = host.socket;
      console.log('The session host handed its ' + r.count + ' session' + (r.count === 1 ? '' : 's') + ' to a new host, on the code on disk. No session ended.');
      return;
    }
    handoff = 'failed';
    console.error('The session host could not hand its sessions to a new host: ' + r.why + '. Every session stays on the host it has, which runs the code it started with. Stop and start the relay once to use the new host code.');
  }
  function run(newCode, again) {
    const commit = guard ? rollback.head() : null;
    if (env.RELAY_TERMINAL !== '1' || !hostOnDisk()) delete env.RELAY_HOST_SOCKET;
    else if (hostGone()) { host = sessionHost.launch(); loaded = sessionHost.codeOnDisk(path.dirname(file)); env.RELAY_HOST_SOCKET = host.socket; }
    if (env.RELAY_HOST_SOCKET) env.RELAY_HOST_HANDOFF = handoff; else delete env.RELAY_HOST_HANDOFF;
    env.RELAY_STARTS = String((Number(env.RELAY_STARTS) || 0) + 1);
    let start = { cmd: [process.execPath, onDisk(file)].concat(process.argv.slice(2)), env };
    if (sessionUser.behind(path.dirname(file))) start = sessionUser.bare(start.cmd, env);
    const me = child = spawn(start.cmd[0], start.cmd.slice(1), { env: start.env, stdio: guard ? ['inherit', 'pipe', 'pipe'] : 'inherit', detached: true });
    const log = rollback.tail();
    if (guard) for (const [from, to] of [[me.stdout, process.stdout], [me.stderr, process.stderr]]) { from.setEncoding('utf8'); from.on('data', (d) => { log.push(d); (to as Writable).write(d); }); }
    let checking = guard, back = null;
    function failed(why) {
      checking = false;
      if (!hostRetried && env.RELAY_HOST_SOCKET && host && log.lines().some((l) => /Could not reach the session host at /.test(l))) {
        hostRetried = true;
        console.error('\nThe relay on ' + String(commit).slice(0, 7) + ' failed its check: ' + why + '. It could not reach the session host, which the new code did not cause, so there is no rollback. Starting a new session host and the relay again, once.');
        back = () => { host.stop(() => { if (stopping) finish(0); else run(newCode, again); }); };
        if (me.exitCode === null && me.signalCode === null) { me.kill('SIGTERM'); setTimeout(() => { if (me.exitCode === null && me.signalCode === null) me.kill('SIGKILL'); }, 10000).unref(); }
        return;
      }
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
          console.error('The folder is on ' + good.slice(0, 7) + ', but its packages do not match: ' + e.message + ' Run bun install in the relay\'s folder.');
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
        if (r.ok) { checking = false; hostRetried = false; if (commit) rollback.passed(commit); console.log('The relay on ' + String(commit).slice(0, 7) + ' passed its check.'); return; }
        failed(r.why);
      });
    }
    me.on('exit', async (code, signal) => {
      if (guard) await Promise.race([Promise.all([me.stdout, me.stderr].map(drained)), new Promise((r) => setTimeout(r, 1000))]);
      if (back && !stopping) { const go = back; back = null; go(); return; }
      if (code === RESTART && !stopping) { await handOver(); if (stopping) { finish(0); return; } console.log('Starting the relay again.'); run(true, false); return; }
      if (checking && !stopping) {
        failed('it stopped' + (code !== null ? ' with exit code ' + code : ' on ' + signal));
        if (back) { const go = back; back = null; go(); return; }
      }
      if (!stopping) {
        console.error('\nThe relay stopped' + (code !== null ? ' with exit code ' + code : ' on ' + signal) + '. The lines above say why.');
        console.error('Its sessions are saved. Start it again (bun run office, or bun relay/server.ts) and they all come back.');
      }
      finish(code === null ? (signal === 'SIGTERM' || signal === 'SIGINT' ? 0 : 1) : code);
    });
  }
  const stop = () => { stopping = true; if (child && child.exitCode === null) child.kill('SIGTERM'); };
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, stop);
  if (env.RELAY_EXIT_WITH_STDIN === '1') { delete env.RELAY_EXIT_WITH_STDIN; process.stdin.on('end', stop).on('error', stop).resume(); }
  run(false, false);
}

export { supervise, RESTART };
