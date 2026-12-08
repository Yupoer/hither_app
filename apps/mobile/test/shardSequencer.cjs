const fs = require('node:fs');
const path = require('node:path');
const Sequencer = require('@jest/test-sequencer').default;

// Each `new World(` boots actor processes, which dominate suite runtime far more than path hashes or file size.
const weight = file => 1 + 50 * (fs.readFileSync(file, 'utf8').match(/new World\(/g) ?? []).length;

class ShardSequencer extends Sequencer {
  shard(tests, { shardIndex, shardCount }) {
    const bins = Array.from({ length: shardCount }, () => ({ weight: 0, tests: [] }));
    const weighted = tests
      .map(test => ({ test, weight: weight(test.path), key: path.relative(test.context.config.rootDir, test.path) }))
      .sort((a, b) => b.weight - a.weight || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    for (const item of weighted) {
      const lightest = bins.reduce((min, bin) => (bin.weight < min.weight ? bin : min));
      lightest.weight += item.weight;
      lightest.tests.push(item.test);
    }
    return bins[shardIndex - 1].tests;
  }
}

module.exports = ShardSequencer;
