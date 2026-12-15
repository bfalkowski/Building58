// The repo's own ESLint rules, wired in eslint.config.js. No package: ESLint loads this file as a plugin.
//
// local/no-comments flags a comment in product code. Two kinds stay allowed:
// - the header block: every comment before the file's first line of code;
// - an eslint-disable comment that gives its reason after ` -- `, and eslint-enable.
// The comments that existed when the rule came in are recorded in eslint-suppressions.json, so only
// a new comment fails lint. See "Comments in product code" in README.md.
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

export default { meta: { name: 'local' }, rules: { 'no-comments': noComments, 'no-wall-clock': noWallClock } };
