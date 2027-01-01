import stylistic from '@stylistic/eslint-plugin';
import vue from 'eslint-plugin-vue';
import typescript from 'typescript-eslint';

export default typescript.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/vendor/**',
      '**/*.generated.ts',
      '**/dist/**',
      'demo-dist/**',
      'docs/.vitepress/cache/**',
      'artifacts/**',
      'app/src-tauri/**',
      'src/ai/speech/vendor/**',
      'test/reference/out/**',
    ],
  },
  ...typescript.configs.recommended,
  ...vue.configs['flat/essential'],
  {
    files: ['**/*.vue'],
    languageOptions: { parserOptions: { parser: typescript.parser } },
  },
  {
    plugins: { '@stylistic': stylistic },
    rules: {
      'one-var': ['error', 'never'],
      curly: ['error', 'all'],
      eqeqeq: ['error', 'always', { null: 'ignore' }],
      'no-sequences': 'error',
      'prefer-const': 'error',
      'object-shorthand': 'error',
      '@stylistic/lines-between-class-members': ['error', 'always', { exceptAfterSingleLine: true }],
      '@stylistic/max-statements-per-line': ['error', { max: 1 }],
      '@typescript-eslint/consistent-type-imports': ['error', { disallowTypeAnnotations: false }],
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none' },
      ],
      '@typescript-eslint/ban-ts-comment': ['error', { 'ts-ignore': 'allow-with-description' }],
      // The types already say what is known not to be null.
      '@typescript-eslint/no-non-null-assertion': 'off',
      // `any` is part of the public API where any value is taken.
      '@typescript-eslint/no-explicit-any': 'off',
      'vue/multi-word-component-names': 'off',
      // The layers below the interface use reactivity only, and run without a browser.
      'vue/prefer-import-from-vue': 'off',
    },
  },
  // The template may change a variable that the script does not.
  { files: ['**/*.vue'], rules: { 'prefer-const': 'off' } },
  {
    // The browser tests hand each other helpers and run code inside the page.
    files: ['test/**'],
    rules: { '@typescript-eslint/no-unused-vars': 'off', '@stylistic/max-statements-per-line': 'off' },
  },
);
