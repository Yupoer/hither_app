const full = require('../eslint.config.js');
const eslintOnly = require('./eslint-only-rules.cjs');

module.exports = [
  ...full.map(entry => entry.rules
    ? { ...entry, rules: Object.fromEntries(Object.entries(entry.rules).filter(([name]) => eslintOnly.has(name))) }
    : entry),
  { linterOptions: { reportUnusedDisableDirectives: 'off' } },
];
