// The repo's own ESLint rules, wired in eslint.config.js. No package: ESLint loads this file as a plugin.
//
// local/no-comments flags a comment in product code. Two kinds stay allowed:
// - the header block: every comment before the file's first line of code;
// - an eslint-disable comment that gives its reason after ` -- `, and eslint-enable.
// The comments that existed when the rule came in are recorded in eslint-suppressions.json, so only
// a new comment fails lint. See "Comments in product code" in README.md.
// local/no-fixed-wait flags, in relay/test, sleep(n) or delay(n) with a number, Bun.sleep, setInterval, and an assert
// on elapsed time (a name like elapsed or duration, or Date.now() - x, beside a number). Today's ones are in eslint-suppressions.json.
const MESSAGE = 'No new comments: put a rule in a test or lint rule, behavior in a test or the header block, and history in the pull request.';
const DIRECTIVE = /^\s*eslint-(disable|disable-line|disable-next-line)\s.*\s--\s*\S/;
const ENABLE = /^\s*eslint-enable\b/;

const noComments = {
  meta: {
    type: 'suggestion',
    docs: { description: 'Disallow comments in product code, except the header block and reasoned eslint-disable lines' },
    schema: [],
    messages: { comment: MESSAGE }
  },
  create(context) {
    const source = context.sourceCode;
    return {
      Program(node) {
        const first = source.getFirstToken(node, { includeComments: false });
        const codeStart = first ? first.range[0] : Infinity;
        for (const comment of source.getAllComments()) {
          if (comment.type === 'Shebang') continue;
          if (comment.range[1] <= codeStart) continue;
          if (DIRECTIVE.test(comment.value) || ENABLE.test(comment.value)) continue;
          context.report({ loc: comment.loc, messageId: 'comment' });
        }
      }
    };
  }
};

const CLOCK_MESSAGE = 'Do not read the wall clock in a test. Inject a clock with mock.timers.enable, or pass the time in.';
const isName = (node, name) => node && node.type === 'Identifier' && node.name === name;
const isGlobalObject = (node) => isName(node, 'global') || isName(node, 'globalThis');
const isMember = (node, object, property) => node && node.type === 'MemberExpression' && !node.computed && isName(node.object, object) && isName(node.property, property);

const noWallClock = {
  meta: {
    type: 'problem',
    docs: { description: 'Disallow Date.now(), new Date() and setTimeout in a test that does not inject its clock' },
    schema: [],
    messages: { clock: CLOCK_MESSAGE }
  },
  create(context) {
    const found = [];
    let injected = false;
    return {
      CallExpression(node) {
        const c = node.callee;
        if (isMember(c, 'Date', 'now') || isName(c, 'setTimeout') || (c.type === 'MemberExpression' && !c.computed && isGlobalObject(c.object) && isName(c.property, 'setTimeout'))) found.push(node);
        if (c.type === 'MemberExpression' && !c.computed && isName(c.property, 'enable') && c.object.type === 'MemberExpression' && isName(c.object.property, 'timers')) injected = true;
      },
      NewExpression(node) {
        if (isName(node.callee, 'Date') && node.arguments.length === 0) found.push(node);
      },
      AssignmentExpression(node) {
        const l = node.left;
        if (l.type === 'MemberExpression' && !l.computed && isGlobalObject(l.object) && isName(l.property, 'Date')) injected = true;
      },
      'Program:exit'() {
        if (injected) return;
        for (const node of found) context.report({ node, messageId: 'clock' });
      }
    };
  }
};

const WAIT_MESSAGE = 'Do not wait a fixed time or assert on elapsed time in a test. Wait for the event, or use the fake clock.';
const SLEEP_NAMES = new Set(['sleep', 'delay']);
const ASSERT_NAMES = new Set(['assert', 'expect']);
const ELAPSED = /elapsed|\btook\b|duration/i;
const NOW_DIFF = /(Date|performance)\.now\(\)\s*-/;
const assertRoot = (callee) => {
  let n = callee;
  while (n && (n.type === 'MemberExpression' || n.type === 'CallExpression')) n = n.type === 'CallExpression' ? n.callee : n.object;
  return n && n.type === 'Identifier' && (ASSERT_NAMES.has(n.name) || n.name === 't');
};
const inMemberChain = (node) => node.parent && node.parent.type === 'MemberExpression' && node.parent.object === node;

const noFixedWait = {
  meta: {
    type: 'problem',
    docs: { description: 'Disallow sleeps, setInterval and asserts on elapsed time in a test' },
    schema: [],
    messages: { wait: WAIT_MESSAGE }
  },
  create(context) {
    const source = context.sourceCode;
    return {
      CallExpression(node) {
        const c = node.callee;
        const literal = node.arguments.length > 0 && node.arguments[0].type === 'Literal' && typeof node.arguments[0].value === 'number';
        const bad = isName(c, 'setInterval')
          || (c.type === 'MemberExpression' && !c.computed && isGlobalObject(c.object) && isName(c.property, 'setInterval'))
          || isMember(c, 'Bun', 'sleep') || isMember(c, 'Bun', 'sleepSync')
          || (c.type === 'Identifier' && SLEEP_NAMES.has(c.name) && literal);
        const text = source.getText(node);
        const elapsedAssert = !inMemberChain(node) && assertRoot(c) && /\bassert\b|\bexpect\b/.test(text) && (NOW_DIFF.test(text) || (ELAPSED.test(text) && /[<>]|toBe|equal|\d/.test(text)));
        if (bad || elapsedAssert) context.report({ node, messageId: 'wait' });
      }
    };
  }
};

export default { meta: { name: 'local' }, rules: { 'no-comments': noComments, 'no-wall-clock': noWallClock, 'no-fixed-wait': noFixedWait } };
