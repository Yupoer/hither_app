const path = require('node:path');
const fs = require('node:fs');
const { setTimeout: realTimeout, clearTimeout: clearRealTimeout } = require('node:timers');
const { isMainThread, parentPort, workerData, threadId } = require('node:worker_threads');
require('../pinnedLocale.cjs');

if (process.env.NODE_ENV == null) process.env.NODE_ENV = 'test';
if (process.env.JEST_WORKER_ID == null) process.env.JEST_WORKER_ID = '1';

function fail(error) {
  const message = `[headless-actor] ${error?.stack ?? String(error)}\n`;
  if (!isMainThread && parentPort) {
    process.stderr.write(message);
  } else {
    fs.writeSync(2, message);
  }
  process.exit(1);
}

process.on('uncaughtException', fail);
process.on('unhandledRejection', fail);
const lifetimeMs = require('./actor.config.cjs').testTimeout;
const lifetimeTimer = realTimeout(() => fail(new Error(`Headless actor lifetime exceeded ${lifetimeMs} ms`)), lifetimeMs);

async function main() {
  const mobileRoot = path.resolve(__dirname, '../..');
  const { NullConsole } = require('@jest/console');
  const originalConsole = globalThis.console;
  globalThis.console = new NullConsole(process.stdout, process.stderr);

  const workerMode = !isMainThread && Boolean(parentPort);
  if (workerMode) {
    globalThis.__HEADLESS_SPEC__ = workerData.spec;
    globalThis.__HEADLESS_PID__ = threadId;
  }

  const loader = require('./loader.cjs').install({
    mobileRoot,
    precompiled: workerMode ? workerData.compiled : undefined,
    onCompiled: workerMode
      ? (filename, entry) => parentPort.postMessage({ type: '__compiled__', filename, entry })
      : undefined,
  });

  let disconnected;
  if (workerMode) {
    const listeners = new Set();
    let resolveDisconnect;
    disconnected = new Promise(resolve => { resolveDisconnect = resolve; });
    parentPort.on('message', message => {
      if (message && message.type === '__disconnect__') {
        resolveDisconnect();
        return;
      }
      for (const listener of [...listeners]) listener(message);
    });
    globalThis.__HEADLESS_IPC__ = {
      send: message => {
        try {
          parentPort.postMessage(message);
        } catch {
          parentPort.postMessage(JSON.parse(JSON.stringify(message)));
        }
      },
      on: listener => listeners.add(listener),
      off: listener => listeners.delete(listener),
    };
  } else {
    globalThis.__HEADLESS_IPC__ = {
      send: process.send.bind(process),
      on: listener => process.on('message', listener),
      off: listener => process.off('message', listener),
    };
    disconnected = new Promise(resolve => process.once('disconnect', resolve));
  }

  try {
    await require('./runtime.cjs').run(loader.jest);
    // The owner disconnects only after receiving the close result.
    await disconnected;
  } finally {
    clearRealTimeout(lifetimeTimer);
    loader.cleanup();
    globalThis.console = originalConsole;
    delete globalThis.__HEADLESS_IPC__;
    if (workerMode) {
      delete globalThis.__HEADLESS_SPEC__;
      delete globalThis.__HEADLESS_PID__;
      parentPort.close();
    }
  }
}

void main().catch(fail);
