// The hook that takes the Jira site address out of gh pr create and gh pr comment (relay/jira-scrub-hook.ts), run as the real PreToolUse command.
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync } from 'child_process';
import test from 'node:test';
import assert from 'node:assert';
import * as hook from '../jira-scrub-hook.ts';

const HOST = 'acme-secret.atlassian.net';
const URL_ = 'https://' + HOST;

function run(command, cwd, env = { RELAY_JIRA_URL: URL_ }) {
  const input = JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd });
  const r = spawnSync(process.execPath, [path.join(import.meta.dirname, '..', 'jira-scrub-hook.ts')], { input, encoding: 'utf8', env: Object.assign({}, process.env, { RELAY_JIRA_URL: '' }, env) });
  assert.strictEqual(r.status, 0, r.stderr);
  return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput : null;
}

test('a body in the command is rewritten for gh pr create and gh pr comment, and left alone for other commands', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jira-hook-'));
  for (const verb of ['create', 'comment']) {
    const out = run('gh pr ' + verb + ' --body "see ' + HOST + '/browse/B58-1"', dir);
    assert.strictEqual(out.permissionDecision, 'allow');
    assert.strictEqual(out.updatedInput.command, 'gh pr ' + verb + ' --body "see the Jira site/browse/B58-1"');
  }
  assert.strictEqual(run('gh -R o/r pr edit 3 --body "' + HOST + '"', dir).updatedInput.command, 'gh -R o/r pr edit 3 --body "the Jira site"');
  assert.strictEqual(run("gh pr comment 5 --body-file - <<'EOF'\nsee " + HOST + "\nEOF", dir).updatedInput.command, "gh pr comment 5 --body-file - <<'EOF'\nsee the Jira site\nEOF", 'a heredoc body');
  assert.strictEqual(run('gh pr create --body "$(cat <<\'EOF\'\nsee ' + HOST + '\nEOF\n)"', dir).updatedInput.command, 'gh pr create --body "$(cat <<\'EOF\'\nsee the Jira site\nEOF\n)"', 'a heredoc in a substitution');
  assert.strictEqual(run("gh pr create --body 'a; b | " + HOST + "'", dir).updatedInput.command, "gh pr create --body 'a; b | the Jira site'", 'a body with ; and |');
  assert.strictEqual(run("cat <<'EOF'\n" + HOST + "\nEOF", dir), null, 'a heredoc with no gh post stays');
  assert.strictEqual(run('echo ' + HOST, dir), null, 'not a post');
  assert.strictEqual(run('gh pr view --json body # ' + HOST, dir), null, 'not create or comment');
  assert.strictEqual(run('gh pr create --body "plain"', dir), null, 'nothing to change');
  assert.strictEqual(run('gh pr create --body "' + HOST + '"', dir, { RELAY_JIRA_URL: '' }), null, 'no host known');
});

test('a body file named by --body-file or -F is rewritten in place', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jira-hook-'));
  for (const flag of ['--body-file .pr-body.md', '-F .pr-body.md', '--body-file=".pr-body.md"']) {
    fs.writeFileSync(path.join(dir, '.pr-body.md'), 'Ticket at https://' + HOST.toUpperCase() + '/x and ' + HOST + '\n');
    assert.strictEqual(run('gh pr create --title t ' + flag, dir), null, 'the command is unchanged');
    assert.strictEqual(fs.readFileSync(path.join(dir, '.pr-body.md'), 'utf8'), 'Ticket at https://the Jira site/x and the Jira site\n');
  }
  assert.strictEqual(run('gh pr comment 3 --body-file missing.md', dir), null, 'a missing file lets it through');
});

test('merge adds the hook with the host only when the relay knows one', () => {
  const base = { PreToolUse: [{ matcher: 'X', hooks: [] }] };
  assert.strictEqual(hook.merge(base, {}), base);
  const got = hook.merge(base, { RELAY_JIRA_URL: URL_ });
  assert.strictEqual(got.PreToolUse.length, 2);
  assert.ok(got.PreToolUse[1].hooks[0].command.startsWith("RELAY_JIRA_URL='" + URL_ + "' "));
  assert.ok(hook.merge(undefined, { RELAY_JIRA_URL: URL_ }).PreToolUse.length === 1);
});
