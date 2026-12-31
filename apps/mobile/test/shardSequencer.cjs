const fs = require('node:fs');
const path = require('node:path');
const Sequencer = require('@jest/test-sequencer').default;

const historicalTimings = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'shard-timings.json'), 'utf8'),
);

function relativeKey(test) {
  return path.relative(test.context.config.rootDir, test.path).split(path.sep).join('/');
}

function weight(test, key) {
  const recorded = historicalTimings[key];
  if (typeof recorded === 'number' && Number.isFinite(recorded) && recorded > 0) {
    return recorded;
  }
  const worlds = (fs.readFileSync(test.path, 'utf8').match(/new World\(/g) ?? []).length;
  return 0.5 + Math.min(4.5, 1.5 * worlds);
}

function rank(tests) {
  return tests
    .map(test => {
      const key = relativeKey(test);
      return { test, key, weight: weight(test, key) };
    })
    .sort((a, b) => b.weight - a.weight || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

class ShardSequencer extends Sequencer {
  shard(tests, { shardIndex, shardCount }) {
    const bins = Array.from({ length: shardCount }, () => ({ weight: 0, tests: [] }));
    for (const item of rank(tests)) {
      const lightest = bins.reduce((min, bin) => (bin.weight < min.weight ? bin : min));
      lightest.weight += item.weight;
      lightest.tests.push(item.test);
    }
    return bins[shardIndex - 1].tests;
  }

  sort(tests) {
    return rank(tests).map(item => item.test);
  }
}

module.exports = ShardSequencer;
