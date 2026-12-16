// Ask the earlier session on a ticket one question (1368). When a ticket comes back, the Dev that worked on
// it is gone, and the next session would read everything again to answer one thing. ticket.ts ask T-5 "why?"
// forks that Dev's session with claude --fork-session --resume <id> -p, in the folder the Dev worked in, and the
// answer goes on the ticket as a note. The original session's transcript is never changed: a fork has an id of its own.
//   Read only: the fork gets only Read, Grep and Glob (--tools), Edit, Write, Bash and the rest are also denied, and
//   with --permission-mode dontAsk nothing is asked for. It runs as the session user (relay/session-user.ts), in
//   the environment a session gets (relay/session-env.ts), which has no relay key and no ticket token.
//   The question goes in on stdin, so it can never be read as a flag. It is one line of at most MAX_QUESTION characters.
//   The answer is data: it goes through keepLines and noHidden and is cut to MAX_ANSWER characters, with a line saying so.
//   At most MAX_ASKS asks a ticket, counted once the fork has started, whether or not it answered. One ask runs at a
//   time on a ticket. Each ask is a row in spend (role ask, with the ticket and the fork's tokens), so Metrics shows what it cost.
//   The tokens are the result's usage, which is the fork's own. Its modelUsage holds the whole resumed session's history, so
//   it only names the model.
//   The session asked is the newest Dev session the ticket history holds, and its transcript and folder must still be there.
// run() takes what it needs as arguments, so a test starts no claude.
import { spawn } from 'child_process';
import fs from 'fs';
import { keepLines, noHidden, oneLine } from './clean.ts';
import * as prices from './prices.ts';
import * as sessionEnv from './session-env.ts';
import * as sessionUser from './session-user.ts';
import * as seatSteps from './seat-steps.ts';

const CLAUDE = process.env.CLAUDE_CMD || 'claude';
const MAX_ASKS = 3, MAX_ANSWER = 1500, MAX_QUESTION = 1000, MAX_ECHO = 200, LIMIT_MS = 5 * 60 * 1000, MAX_OUT = 4 * 1024 * 1024;
const TOOLS = ['Read', 'Grep', 'Glob'];
const DENIED = ['Edit', 'Write', 'Bash', 'NotebookEdit', 'WebFetch', 'WebSearch', 'Agent'];
const CUT = ' … (cut: the answer was longer than ' + MAX_ANSWER + ' characters)';
const busy = new Set<string>();

const newest = (sessions, ticket) => sessions.filter((s) => s.ticket === ticket).sort((a, b) => (b.at || 0) - (a.at || 0))[0] || null;

function promptOf(question) {
  return 'A question from the room about the ticket you worked on. Answer from what you did and saw in this session, and from what you can read in the checkout. You are read only now: you cannot change a file or run a command. If you do not know, say so. Answer in plain words, in under 200 words.\n\n' + question;
}

const argsFor = (sessionId) => ['--fork-session', '--resume', sessionId, '-p', '--output-format', 'json', '--tools', TOOLS.join(','), '--disallowedTools', DENIED.join(','), '--permission-mode', 'dontAsk'];

function cap(answer) {
  const text = noHidden(keepLines(answer)).trim();
  return text.length > MAX_ANSWER ? text.slice(0, MAX_ANSWER - CUT.length).trimEnd() + CUT : text;
}

function readOut(stdout) {
  let r;
  try { r = JSON.parse(String(stdout || '').trim()); } catch (e) { return null; }
  if (!r || typeof r !== 'object') return null;
  const u = r.usage && typeof r.usage === 'object' ? r.usage : {};
  const tokens = { input: Number(u.input_tokens) || 0, cacheWrite: Number(u.cache_creation_input_tokens) || 0, cacheRead: Number(u.cache_read_input_tokens) || 0, output: Number(u.output_tokens) || 0 };
  const use = r.modelUsage && typeof r.modelUsage === 'object' ? Object.entries<any>(r.modelUsage) : [];
  const model = use.sort((a, b) => (Number(b[1] && b[1].outputTokens) || 0) - (Number(a[1] && a[1].outputTokens) || 0))[0];
  const models: Record<string, any> = {};
  if (model && (tokens.input || tokens.cacheWrite || tokens.cacheRead || tokens.output)) prices.addUsage(models, model[0], u);
  return { answer: r.is_error === true || typeof r.result !== 'string' ? '' : cap(r.result), error: r.is_error === true, session: typeof r.session_id === 'string' ? r.session_id : null, tokens, models };
}

const noteText = (question, answer) => 'Answer from a read-only fork of the earlier session on this ticket, to «' + question.slice(0, MAX_ECHO) + (question.length > MAX_ECHO ? ' …' : '') + '»: ' + answer;

function exec(cwd, args, input) {
  return new Promise<{ code: number | null; out: string; err: string }>((resolve) => {
    const launched = sessionUser.launch([CLAUDE].concat(args), sessionEnv.build(process.env, {}));
    const child = spawn(launched.cmd[0], launched.cmd.slice(1), { cwd, env: launched.env, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '', err = '', done = false;
    const end = (code) => { if (done) return; done = true; clearTimeout(timer); resolve({ code, out, err }); };
    const timer = setTimeout(() => { child.kill('SIGKILL'); err += 'It took longer than ' + LIMIT_MS / 1000 + ' seconds, so the relay ended it.'; end(null); }, LIMIT_MS);
    child.stdout.on('data', (b) => { if (out.length < MAX_OUT) out += b; });
    child.stderr.on('data', (b) => { if (err.length < 2000) err += b; });
    child.on('error', (e) => { err += e.message; end(null); });
    child.on('close', (code) => end(code));
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

function refusal(ticket, question, sessions, asked, has) {
  if (!question) return [400, { ok: false, error: 'bad_question', message: 'Ask one question: ticket.ts ask ' + ticket + ' "the question".' }];
  if (question.length > MAX_QUESTION) return [400, { ok: false, error: 'bad_question', message: 'Keep the question to ' + MAX_QUESTION + ' characters.' }];
  const session = newest(sessions, ticket);
  if (!session) return [409, { ok: false, error: 'no_session', message: ticket + ' has no earlier session to ask: no Dev worked on it, or the room did not keep its session. Read the ticket and its notes instead.' }];
  if (!has(session)) return [409, { ok: false, error: 'no_session', message: 'The earlier session on ' + ticket + ' is gone: its folder or its transcript is no longer there. Read the ticket and its notes instead.' }];
  if (asked >= MAX_ASKS) return [409, { ok: false, error: 'asks_full', message: ticket + ' has had ' + MAX_ASKS + ' asks, the most a ticket may have. Read the notes on it, which hold the answers.' }];
  if (busy.has(ticket)) return [409, { ok: false, error: 'asking', message: 'An ask on ' + ticket + ' is still running. Wait for its note.' }];
  return null;
}

const hasFiles = (s) => {
  const file = seatSteps.fileOf(s.cwd, s.sessionId, process.env.CLAUDE_CONFIG_DIR);
  return !!file && fs.existsSync(s.cwd) && fs.existsSync(file);
};

async function run({ ticket, question: raw, sessions, asked, spend, add, runner = exec, has = hasFiles }) {
  const question = oneLine(raw);
  const no = refusal(ticket, question, sessions, asked(ticket), has);
  if (no) return no;
  const session = newest(sessions, ticket);
  busy.add(ticket);
  try {
    const got = await runner(session.cwd, argsFor(session.sessionId), promptOf(question));
    const read = readOut(got.out);
    spend(ticket, (read && read.session) || 'ask-' + ticket + '-' + Date.now(), read ? read.tokens : {}, read ? read.models : {});
    if (!read || read.error || !read.answer) return [502, { ok: false, error: 'no_answer', message: 'The earlier session gave no answer' + (got.err ? ': ' + oneLine(got.err, 200) : '') + '. The ask still counts: ' + ticket + ' has ' + Math.max(0, MAX_ASKS - asked(ticket)) + ' left.' }];
    return await add(noteText(question, read.answer));
  } finally {
    busy.delete(ticket);
  }
}

export { run, argsFor, readOut, cap, noteText, newest, MAX_ASKS, MAX_ANSWER, MAX_QUESTION, TOOLS, DENIED };
