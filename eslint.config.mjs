import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import ts from 'typescript-eslint';

export default [
  { ignores: ['**/dist/**', '**/node_modules/**'] },
  js.configs.recommended,
  { files: ['backend/**/*.js'], languageOptions: { sourceType: 'commonjs', globals: globals.node } },
  ...ts.configs.recommended.map((config) => ({ ...config, files: ['frontend/**/*.{ts,tsx}'] })),
  { files: ['frontend/**/*.{ts,tsx}'], plugins: { 'react-hooks': reactHooks }, languageOptions: { globals: globals.browser }, rules: reactHooks.configs.recommended.rules },
];
