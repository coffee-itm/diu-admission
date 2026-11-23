import js from '@eslint/js'
import tseslint from 'typescript-eslint'
import reactHooks from 'eslint-plugin-react-hooks'
import globals from 'globals'

const rawColor = {
  selector:
    'Literal[value=/#[0-9a-fA-F]{3,8}\\b|\\b(?:bg|text|border|ring|from|to|via)-(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\\d{2,3}\\b/]',
  message: 'Use semantic tokens (§15.2), not raw colors or palette classes, in client/*.',
}

export default tseslint.config(
  {
    ignores: [
      '**/playwright-report/**',
      '**/test-results/**',
      'client/ui/src/theme-init.js',
      '**/build.mjs',
      'infra/**',
      '**/dist/**',
      '**/coverage/**',
      '**/node_modules/**',
      'server/db/migrations/**',
      '**/*.config.js',
      'docs/**',
      'load/**',
      'infra/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      '@typescript-eslint/no-explicit-any': 'error',
    },
  },
  {
    files: ['client/candidate/**/*.tsx', 'client/console/**/*.tsx', 'client/ui/**/*.tsx'],
    plugins: { 'react-hooks': reactHooks },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: 'react',
              importNames: ['useMemo', 'useCallback', 'memo'],
              message: 'React Compiler handles memoization (§6.1).',
            },
            { name: 'react-router-dom', message: 'Import from react-router.' },
          ],
        },
      ],
    },
  },
  {
    files: ['client/candidate/**/*.{ts,tsx}', 'client/console/**/*.{ts,tsx}'],
    rules: { 'no-restricted-syntax': ['error', rawColor] },
  },
)
