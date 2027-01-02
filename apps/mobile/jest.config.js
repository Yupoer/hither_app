/** @type {import('jest').Config} */
module.exports = {
  testEnvironment: 'node',
  setupFilesAfterEnv: ['<rootDir>/jest.setup.node.js'],
  testSequencer: '<rootDir>/test/shardSequencer.cjs',
  roots: ['<rootDir>/src'],
  testMatch: [
    '**/__tests__/**/*.test.ts',
    '**/__tests__/useGroupStateRecoveryRace.test.tsx',
  ],
  transform: {
    '^.+\\.tsx?$': '<rootDir>/jest.transformer.oxc.js',
  },
};
