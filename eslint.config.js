'use strict';
const js = require('@eslint/js');
const globals = require('globals');
const tsParser = require('@typescript-eslint/parser');

function copiesOfTracked() {
  try { return require('./relay/icloud-copies.ts').copiesIn(__dirname).map((f) => f.replace(/[\\*?[\]{}()!]/g, '\\$&')); } catch (e) { return []; }
}

module.exports = [
  { ignores: ['node_modules/', '.worktrees/', 'test-results/', ...copiesOfTracked()] },
  js.configs.recommended,
  {
    rules: {
      'prefer-const': 'error',
      // `catch (e)` with no use of e, and `const { id: _id, ...rest }` to drop a key, are how this
      // code is written on purpose. Neither hides a bug, and changing them would touch about 50 lines.
      'no-unused-vars': ['error', { caughtErrors: 'none', ignoreRestSiblings: true }]
    }
  },
  {
    // TypeScript files: a relay .ts file Bun runs as it is, and the .d.ts files that type the page (tsconfig.json).
    files: ['**/*.ts', '**/*.mts', '**/*.cts'],
    languageOptions: { parser: tsParser, sourceType: 'module' }
  },
  {
    // A .d.ts file declares names for other files, like the page's Window, so ESLint's own no-unused-vars,
    // which cannot see declaration merging, calls each one unused. tsc checks these files.
    files: ['**/*.d.ts'],
    rules: { 'no-unused-vars': 'off' }
  },
  {
    files: ['relay/**/*.mts', 'relay/**/*.ts', 'relay/**/*.cts'],
    languageOptions: { globals: globals.node }
  },
  {
    files: ['relay/**/*.js'],
    languageOptions: { sourceType: 'module', globals: globals.node }
  },
  {
    // Loaded with --require by the node of any repo a session runs tests in (relay/session-env.ts), so CommonJS.
    files: ['relay/test/slot-gate.js', 'relay/test/slots.js', 'eslint.config.js'],
    languageOptions: { sourceType: 'commonjs', globals: globals.node }
  },
  {
    // The browser tests run in Node, and the functions they pass to the page run there.
    files: ['relay/test/browser/**/*.js', 'relay/test/browser/**/*.ts'],
    languageOptions: { globals: { ...globals.node, ...globals.browser } }
  },
  {
    // The pages share one global scope. Their own scripts talk through window, so only what the
    // CDN script tags load needs naming here. Terminal and FitAddon are read from window too.
    files: ['office/**/*.js', 'shared/**/*.js'],
    languageOptions: { sourceType: 'script', globals: { ...globals.browser, THREE: 'readonly' } }
  },
  {
    // Tools Bun runs on this computer, written with import and export.
    files: ['.githooks/**/*.js', 'office/baked/**/*.js', 'office/record-trailer.js', 'office/trailer-music.js'],
    languageOptions: { sourceType: 'module', globals: globals.node }
  },
  {
    // Relay code cannot switch a rule off for one line, so a copy of clean() fails lint with no way around it.
    files: ['relay/**/*.js', 'relay/**/*.mts', 'relay/**/*.ts', 'relay/**/*.cts'],
    ignores: ['relay/test/**'],
    linterOptions: { noInlineConfig: true, reportUnusedInlineConfigs: 'off' },
    rules: {
      'no-restricted-syntax': ['error', {
        selector: 'Literal[regex.pattern=/\\\\x[01][0-9a-fA-F]|\\\\x[79][fF]/]',
        message: 'Use oneLine or keepLines from relay/clean.ts. Do not copy the control character regex.'
      }]
    }
  },
  {
    // Removing control characters is what clean.js does, and terminal.js reads terminal escape codes.
    files: ['relay/clean.ts', 'relay/terminal.ts'],
    rules: { 'no-control-regex': 'off', 'no-restricted-syntax': 'off' }
  },
  {
    files: ['eslint-local.js'],
    languageOptions: { sourceType: 'commonjs', globals: globals.node }
  },
  {
    // No new comments in product code. eslint-suppressions.json holds the ones that exist now.
    files: ['relay/**/*.js', 'office/**/*.js', 'shared/**/*.js', 'relay/**/*.mts', 'relay/**/*.ts', 'relay/**/*.cts', 'office/**/*.ts', 'shared/**/*.ts'],
    ignores: ['relay/test/**'],
    plugins: { local: require('./eslint-local.js') },
    rules: { 'local/no-comments': 'error' }
  },
  {
    // A fixed wait in the page guesses how long something takes, and a slow computer makes the guess
    // wrong (T-278). Wait for the event the thing sends, or let the relay type a first prompt.
    files: ['office/**/*.js', 'shared/**/*.js'],
    rules: {
      'no-restricted-syntax': ['error', {
        selector: "NewExpression[callee.name='Promise'] CallExpression[callee.name='setTimeout']",
        message: 'Wait for the event, or use delivery.promptOnce in the relay. Do not wait a fixed time.'
      }]
    }
  }
];
