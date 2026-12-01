// @ts-check
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import globals from 'globals';

/**
 * Money rule (FR-LED-3): money is bigint minor units. Converting an amount to a JS number,
 * parsing floats, or doing fractional maths on amounts is forbidden in application code.
 */
const moneyRules = [
  {
    selector: "CallExpression[callee.name='parseFloat']",
    message: 'No floats for money: parseFloat is banned.',
  },
  {
    selector: "CallExpression[callee.object.name='Number'][callee.property.name='parseFloat']",
    message: 'No floats for money: Number.parseFloat is banned.',
  },
  {
    selector: "CallExpression[callee.name='Number'] > Identifier[name=/amount/i]",
    message: 'Do not convert amounts to number; keep bigint minor units.',
  },
  {
    selector: "CallExpression[callee.name='Number'] > MemberExpression[property.name=/amount/i]",
    message: 'Do not convert amounts to number; keep bigint minor units.',
  },
  {
    selector: "CallExpression[callee.property.name='toFixed']",
    message: 'toFixed implies float money; format with @aegis/money instead.',
  },
  {
    selector: 'BinaryExpression[operator=/^[*\\/]$/] > Literal[raw=/\\./]',
    message: 'Fractional literals in arithmetic are banned; use integer basis points.',
  },
];

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/.next/**',
      '**/node_modules/**',
      '**/.turbo/**',
      'docs/planning/**',
      'plugins/**',
      '**/coverage/**',
      '**/next-env.d.ts',
      'apps/docs/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.node } },
    rules: {
      'no-restricted-syntax': ['error', ...moneyRules],
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/consistent-type-imports': 'error',
      'no-console': ['error', { allow: ['warn', 'error'] }],
    },
  },
  {
    files: ['**/*.test.ts', '**/cli.ts', 'scripts/**', '**/seed*.ts', 'load/**'],
    rules: { 'no-console': 'off' },
  },
);
