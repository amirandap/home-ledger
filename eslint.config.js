'use strict'
/** Lo que revisa `npm run check`: errores reales (variables sin definir o sin usar, reglas de los hooks). Nada de estilo. */
const js = require('@eslint/js')
const globals = require('globals')
const react = require('eslint-plugin-react')
const hooks = require('eslint-plugin-react-hooks')

const comunes = {
  ...js.configs.recommended.rules,
  'no-unused-vars': ['error', { argsIgnorePattern: '^_', caughtErrors: 'none' }],
  'no-empty': ['error', { allowEmptyCatch: true }],
}

module.exports = [
  { ignores: ['dist/**', 'data/**'] },
  { files: ['**/*.js'], ignores: ['src/**'], languageOptions: { sourceType: 'commonjs', globals: globals.node }, rules: comunes },
  {
    files: ['src/**/*.{js,jsx}'],
    plugins: { react, 'react-hooks': hooks },
    settings: { react: { version: '18' } },
    languageOptions: { sourceType: 'module', globals: globals.browser, parserOptions: { ecmaFeatures: { jsx: true } } },
    rules: { ...comunes, ...hooks.configs.recommended.rules, 'react/jsx-uses-vars': 'error', 'react/jsx-no-undef': 'error', 'react/jsx-key': 'error' },
  },
]
