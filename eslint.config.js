import js from '@eslint/js';
import globals from 'globals';
import tsParser from '@typescript-eslint/parser';
import local from './eslint-local.js';

async function copiesOfTracked() {
  try { return (await import('./relay/icloud-copies.ts')).copiesIn(import.meta.dirname).map((f) => f.replace(/[\\*?[\]{}()!]/g, '\\$&')); } catch (e) { return []; }
}

export default [
  { ignores: ['node_modules/', '.worktrees/', 'test-results/', ...(await copiesOfTracked())] },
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
    // which cannot see declaration merging, calls each one unused, and no-undef does not know the DOM's type
    // names, such as HTMLElementTagNameMap. tsc checks these files.
    files: ['**/*.d.ts'],
    rules: { 'no-unused-vars': 'off', 'no-undef': 'off' }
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
    files: ['eslint.config.js', 'eslint-local.js'],
    languageOptions: { sourceType: 'module', globals: globals.node }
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
    // No new comments in product code. eslint-suppressions.json holds the ones that exist now.
    files: ['relay/**/*.js', 'office/**/*.js', 'shared/**/*.js', 'relay/**/*.mts', 'relay/**/*.ts', 'relay/**/*.cts', 'office/**/*.ts', 'shared/**/*.ts'],
    ignores: ['relay/test/**'],
    plugins: { local },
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
  },
  {
    // A test that reads the wall clock passes on its PR and fails on main later (the Merges today dial, the review desk timeout).
    // eslint-suppressions.json holds the ones that exist now.
    files: ['relay/test/**/*.js', 'relay/test/**/*.ts'],
    plugins: { local },
    rules: { 'local/no-wall-clock': 'error', 'local/no-fixed-wait': 'error' }
  }
];
