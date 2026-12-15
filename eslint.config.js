'use strict';
// Lint rules for ThermalScan. Each rule here bans a pattern that has caused a
// bug or that agents copy; there are no eslint-disable comments in the repo,
// and CI keeps it that way (--no-inline-config).
const js = require('@eslint/js');
const globals = require('globals');

module.exports = [
  { ignores: ['node_modules/', 'out/'] },
  js.configs.recommended,
  {
    files: ['**/*.js'],
    languageOptions: { ecmaVersion: 2022, sourceType: 'commonjs', globals: { ...globals.node, ...globals.browser } },
    rules: {
      // A swallowed error hides a fallback the report never mentions.
      'no-empty': ['error', { allowEmptyCatch: false }],
      eqeqeq: ['error', 'always', { null: 'ignore' }],
      'no-unused-vars': ['error', { args: 'after-used', caughtErrors: 'none' }],
      'no-restricted-syntax': ['error',
        {
          // A catch with no statements (a comment does not count) drops the error silently.
          selector: 'CatchClause > BlockStatement[body.length=0]',
          message: 'Do not swallow errors. Record a warning the person will see, or let the error through.',
        },
        {
          // parseFloat(x) || 0 turns a typo into a zero-sized room.
          selector: "LogicalExpression[operator='||'][left.type='CallExpression'][left.callee.name=/^(parseFloat|parseInt|Number)$/][right.value=0]",
          message: 'Do not turn bad input into 0. Validate it and tell the person (see num() in src/engine.js).',
        },
      ],
    },
  },
  {
    // The page script: a classic script whose functions are called from onclick attributes.
    files: ['src/app.js'],
    languageOptions: { sourceType: 'script', globals: { pdfjsLib: 'readonly', Chart: 'readonly' } },
    rules: { 'no-unused-vars': ['error', { vars: 'local', args: 'after-used' }] },
  },
];
