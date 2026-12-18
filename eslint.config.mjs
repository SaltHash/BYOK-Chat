import js from '@eslint/js'
import tseslint from 'typescript-eslint'
import reactHooks from 'eslint-plugin-react-hooks'
import globals from 'globals'

// Unused locals/imports are errors. Unused callback params are allowed because
// react-markdown, DOM, and SDK callbacks dictate their arity.
const unusedVars = ['error', { args: 'none', varsIgnorePattern: '^_', ignoreRestSiblings: true, caughtErrors: 'none' }]

export default tseslint.config(
  { ignores: ['dist/**', 'node_modules/**', 'agents_storage/**', 'coverage/**', '.pr/**', '.wrangler/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      '@typescript-eslint/no-unused-vars': unusedVars,
      '@typescript-eslint/no-explicit-any': 'warn',
      '@typescript-eslint/no-unused-expressions': ['error', { allowShortCircuit: true, allowTernary: true }],
    },
  },
  {
    // Test fixtures often import helpers they only sometimes exercise; report, don't churn.
    files: ['**/*.test.mjs', 'tests/**/*.mjs'],
    rules: { '@typescript-eslint/no-unused-vars': ['warn', { args: 'none', varsIgnorePattern: '^_', ignoreRestSiblings: true, caughtErrors: 'none' }] },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    languageOptions: { globals: globals.browser },
    plugins: { 'react-hooks': reactHooks },
    rules: reactHooks.configs.recommended.rules,
  },
  {
    files: ['public/sw.js'],
    languageOptions: { globals: globals.serviceworker },
  },
  {
    files: ['server/**/*.mjs', 'worker/**/*.mjs', 'scripts/**/*.mjs', 'tests/**/*.mjs', 'src/**/*.test.mjs', '*.mjs', '*.ts'],
    languageOptions: { globals: globals.node },
  },
)
