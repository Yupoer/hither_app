const full = require('../eslint.config.js');
const eslintOnly = require('./eslint-only-rules.cjs');
const SKIP_COMPILER_CONFIG_RULES = new Set(['react-hooks/config', 'react-hooks/gating']);

module.exports = [
  ...full.map(entry => entry.rules
    ? { ...entry, rules: Object.fromEntries(Object.entries(entry.rules).filter(([name]) => eslintOnly.has(name) && !SKIP_COMPILER_CONFIG_RULES.has(name))) }
    : entry),
  { linterOptions: { reportUnusedDisableDirectives: 'off' } },
];
