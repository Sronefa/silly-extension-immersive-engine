import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist/**', 'node_modules/**', 'test-results/**', 'playwright-report/**', 'app/dist/**', 'app/src-tauri/target/**', 'app/src-tauri/gen/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      '@typescript-eslint/consistent-type-imports': 'error',
    },
  },
  {
    // Layer rule from the plan: only src/host may touch SillyTavern, and the engine core imports nothing outside itself.
    files: ['src/core/**/*.ts', 'src/systems/**/*.ts'],
    rules: {
      'no-restricted-imports': ['error', { patterns: ['**/host/**', '**/ui/**', '**/ai/**', '**/game/**', '**/agents/**', 'preact', 'preact/*', '@preact/*'] }],
      'no-restricted-globals': ['error', 'SillyTavern', 'window', 'document', 'localStorage'],
    },
  },
  {
    files: ['src/ai/**/*.ts'],
    rules: {
      'no-restricted-imports': ['error', { patterns: ['**/ui/**', '**/game/**', '**/host/sillytavern*'] }],
      'no-restricted-globals': ['error', 'SillyTavern'],
    },
  },
  {
    // Agents run through the AI gateway and the host ports; they never touch SillyTavern or the UI directly.
    files: ['src/agents/**/*.ts'],
    rules: {
      'no-restricted-imports': ['error', { patterns: ['**/ui/**', '**/game/**', '**/host/sillytavern*', 'preact', 'preact/*', '@preact/*'] }],
      'no-restricted-globals': ['error', 'SillyTavern', 'window', 'document', 'localStorage'],
    },
  },
  {
    files: ['scripts/**/*.mjs', 'tests/**/*.mjs', 'playwright.config.ts'],
    languageOptions: { globals: { process: 'readonly', console: 'readonly', URL: 'readonly', fetch: 'readonly', AbortController: 'readonly' } },
  },
);
