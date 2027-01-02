const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: realTimeout, clearTimeout: clearRealTimeout } = require('node:timers');
const { Worker } = require('node:worker_threads');
const { Backend, EPOCH } = require('./backend.cjs');
const mobileRoot = path.dirname(require.resolve('../../package.json'));
const compileCacheDir = path.join(mobileRoot, 'node_modules/.cache/hither-headless/v8-compile-cache');
const sharedCompiled = new Map();

function toRealm(value) {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    const out = new Array(value.length);
    for (let i = 0; i < value.length; i++) out[i] = toRealm(value[i]);
    return out;
  }
  const out = {};
  for (const key of Object.keys(value)) {
    const entry = value[key];
    if (entry !== undefined) out[key] = toRealm(entry);
  }
  return out;
}

function spawnActorWorker(spec) {
  const worker = new Worker(require.resolve('./actor.cjs'), {
    workerData: {
      spec,
      compiled: sharedCompiled,
    },
    env: {
      ...process.env,
      NODE_COMPILE_CACHE: process.env.NODE_COMPILE_CACHE || compileCacheDir,
    },
    stdout: true,
    stderr: true,
  });
  const handle = new EventEmitter();
  handle.pid = worker.threadId;
  handle.connected = true;
  handle.exitCode = null;
  handle.signalCode = null;
  handle.stdout = worker.stdout;
  handle.stderr = worker.stderr;
  let killed = false;
  let exited = false;
  handle.send = message => {
    if (!handle.connected) return false;
    worker.postMessage(message);
    return true;
  };
  handle.disconnect = () => {
    if (!handle.connected) return;
    handle.connected = false;
    try { worker.postMessage({ type: '__disconnect__' }); } catch {}
  };
  handle.kill = () => {
    if (exited || killed) return false;
    killed = true;
    handle.connected = false;
    void worker.terminate();
    return true;
  };
  worker.on('message', message => {
    if (message && message.type === '__compiled__') {
      sharedCompiled.set(message.filename, message.entry);
      return;
    }
    handle.emit('message', message);
  });
  worker.on('error', error => handle.emit('error', error));
  worker.once('exit', code => {
    exited = true;
    handle.connected = false;
    if (killed) {
      handle.signalCode = 'SIGTERM';
      handle.emit('exit', null, 'SIGTERM');
    } else {
      handle.exitCode = code;
      handle.emit('exit', code, null);
    }
  });
  return handle;
}

class World {
  constructor({ recordInput, evidenceRoot = process.env.HITHER_HEADLESS_EVIDENCE } = {}) {
    this.recordInput = recordInput;
    if (evidenceRoot) {
      fs.mkdirSync(evidenceRoot, { recursive: true });
      this.evidenceDirectory = fs.mkdtempSync(path.join(path.resolve(evidenceRoot), 'world-'));
      this.recordEvidence = record => fs.appendFileSync(path.join(this.evidenceDirectory, 'events.jsonl'), `${JSON.stringify({ logicalTime: this.now, ...record })}\n`);
    }
    this.directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hither-headless-'));
    this.devices = new Map();
    this.fatals = [];
    this.revision = 0;
    this.held = [];
    this.holds = new Map();
    this.events = [];
    this.realtimeTrace = [];
    this.now = EPOCH;
    this.backend = new Backend(event => this.events.push(event));
    if (this.evidenceDirectory) fs.writeFileSync(path.join(this.evidenceDirectory, 'world.json'), JSON.stringify({
      formatVersion: 1, ownerPid: process.pid, scratch: this.directory,
      test: globalThis.expect ? globalThis.expect.getState().currentTestName : null,
    }, null, 2));
  }
  check() { assert.equal(this.fatals.length, 0, this.fatals.join('\n')); }
  async device({ id, userId, platform = 'ios', mode, screen, capabilities, authFixtures, updatesFixtures, sessionNotifications }) {
    assert(!this.closed, 'World is closed');
    assert(/^[a-zA-Z0-9_-]+$/.test(id), 'Safe device id required');
    assert(!this.devices.has(id), `Duplicate device ${id}`);
    const device = new Device(this, { id, userId, platform, mode, screen, capabilities, authFixtures, updatesFixtures, sessionNotifications });
    this.devices.set(id, device);
    await device.boot();
    return device;
  }
  hold(rpcName, { phase = 'execution', deviceId, matches } = {}) {
    assert(['execution', 'delivery'].includes(phase));
    assert(matches === undefined || typeof matches === 'function', 'Hold matches must be a predicate');
    this.holds.set(rpcName, { phase, deviceId, matches });
  }
  async release(rpcName, { keep = false } = {}) {
    if (!keep) this.holds.delete(rpcName);
    const ready = this.held.filter(item => item.operation.name === rpcName);
    this.held = this.held.filter(item => item.operation.name !== rpcName);
    for (const item of ready) this.respond(item, this.now);
    await this.settle();
  }
  execute(device, operation, requestedAt) {
    const now = this.backend.now;
    this.backend.now = requestedAt;
    try {
      if (operation.kind === 'auth' && operation.name === 'fixtureSession') return this.backend.execute(device.spec.id, operation);
      if (operation.kind === 'health' && device.online) { assert.equal(operation.name, 'auth.health'); assert.equal(Object.keys(operation.args || {}).length, 0); return { data: {}, error: null }; }
      return device.online ? this.backend.execute(device.spec.id, operation)
        : { data: null, error: { message: 'Network request failed', code: 'NETWORK_ERROR' } };
    } finally { this.backend.now = now; }
  }
  respond(item, executedAt = item.requestedAt) {
    const { device, generation, id, operation } = item;
    if (device.generation !== generation || !device.child?.connected) return;
    let result;
    let fatal;
    try {
      result = Object.hasOwn(item, 'result') ? item.result : this.execute(device, operation, executedAt);
    } catch (error) {
      fatal = error.stack ?? String(error);
      this.fatals.push(fatal);
      result = { data: null, error: { message: fatal } };
    }
    device.child.send({ type: 'response', generation, id, result, fatal });
    this.revision++;
  }
  async settle() {
    for (let round = 0; round < 30; round++) {
      this.check();
      const before = this.revision;
      for (const event of this.events.splice(0)) for (const device of this.devices.values()) {
        if (device.online && device.realtime && device.child?.connected) {
          this.realtimeTrace.push({ deviceId: device.spec.id, event: structuredClone(event) });
          await device.command({ kind: 'event', event });
        }
      }
      const barriers = await Promise.all([...this.devices.values()].filter(d => d.child?.connected)
        .map(device => device.command({ kind: 'barrier' }).then(result => ({ device, result }))));
      const pending = barriers.some(({ device, result }) => result.pending.some(id =>
        !this.held.some(item => item.device === device && item.generation === device.generation && item.id === id)));
      if (!pending && before === this.revision && this.events.length === 0) {
        this.check();
        return;
      }
    }
    throw new Error(`Headless settle exceeded 30 turns; held=${this.held.length}, events=${this.events.length}`);
  }
  async advance(ms) {
    assert(Number.isSafeInteger(ms) && ms >= 0);
    let remaining = ms;
    do {
      const step = Math.min(remaining, 5000);
      this.now += step;
      this.backend.now = this.now;
      await Promise.all([...this.devices.values()].map(device => device.command({ kind: 'advance', ms: step })));
      await this.settle();
      remaining -= step;
    } while (remaining > 0);
  }
  async waitFor(device, predicate, description = 'device observation') {
    let value;
    for (let round = 0; round < 30; round++) {
      await this.settle();
      value = await device.observe();
      if (predicate(value)) return value;
    }
    throw new Error(`Did not observe ${description}: ${JSON.stringify(value)}`);
  }
  async processMeetTimes() {
    this.check();
    const count = require('./backend-schedule.cjs').processDue(this.backend);
    this.recordEvidence?.({ type: 'scheduler', name: 'process_meet_time_pushes', count });
    await this.settle();
    return count;
  }
  async close() {
    if (this.closed) return;
    this.closed = true;
    const errors = [];
    for (const device of this.devices.values()) {
      try { await device.dispose(); } catch (error) { errors.push(error); }
    }
    const resolved = path.resolve(this.directory);
    assert(resolved.startsWith(`${path.resolve(os.tmpdir())}${path.sep}`) && path.basename(resolved).startsWith('hither-headless-'));
    fs.rmSync(resolved, { recursive: true, force: true });
    try { this.check(); } catch (error) { errors.push(error); }
    if (this.evidenceDirectory) {
      fs.writeFileSync(path.join(this.evidenceDirectory, 'backend.json'), JSON.stringify(this.backend,
        (_key, value) => value instanceof Map ? [...value.entries()] : value instanceof Set ? [...value] : value, 2));
      fs.writeFileSync(path.join(this.evidenceDirectory, 'cleanup.json'), JSON.stringify({
        scratchRemoved: !fs.existsSync(this.directory),
        actors: [...this.devices.values()].map(device => ({ id: device.spec.id, generation: device.generation,
          childClosed: device.child === null, disposal: device.disposal })),
        errors: errors.map(error => error.stack ?? String(error)),
      }, null, 2));
    }
    if (errors.length) throw new AggregateError(errors, `Headless disposal failed: ${errors.map(error => error.stack ?? error).join('\n')}`);
  }
}

class Device {
  constructor(world, spec) {
    this.world = world;
    this.spec = spec;
    this.generation = 0;
    this.online = true;
    this.realtime = true;
    this.nextCommand = 0;
    this.pending = new Map();
    this.context = null;
    this.host = { call: input => this.command({ kind: 'host', input }), mount: screen => this.command({ kind: 'mount', screen }) };
  }
  async boot() {
    this.generation++;
    const directory = path.join(this.world.directory, this.spec.id);
    fs.mkdirSync(directory, { recursive: true });
    const generation = this.generation;
    this.logs = '';
    this.child = spawnActorWorker({ ...this.spec, directory, generation, now: this.world.now });
    this.child.stdout.on('data', chunk => { this.logs = (this.logs + chunk).slice(-16000); });
    this.child.stderr.on('data', chunk => { this.logs = (this.logs + chunk).slice(-16000); });
    let ready;
    let failed;
    const boot = new Promise((resolve, reject) => { ready = resolve; failed = reject; });
    this.exited = new Promise(resolve => this.child.once('exit', (code, signal) => {
      this.world.recordEvidence?.({ kind: 'actor-exit', deviceId: this.spec.id, generation,
        pid: this.child.pid, code, signal, logs: this.logs });
      for (const { reject, timer } of this.pending.values()) {
        clearRealTimeout(timer);
        reject(new Error(`Device ${this.spec.id} exited (${code}/${signal}): ${this.logs}`));
      }
      this.pending.clear();
      failed(new Error(`Device ${this.spec.id} failed boot (${code}/${signal}): ${this.logs}`));
      resolve({ code, signal });
    }));
    this.child.on('error', failed);
    this.child.on('message', wire => {
      const message = toRealm(wire);
      if (message.generation !== generation) return;
      if (message.type === 'stage') { this.logs += `\n${message.value}`; return; }
      if (message.type === 'ready') {
        this.world.recordEvidence?.({ kind: 'actor-ready', deviceId: this.spec.id, generation,
          pid: this.child.pid, platform: this.spec.platform, mode: this.spec.mode, screen: this.spec.screen });
        ready(); return;
      }
      if (message.type === 'request') {
        const item = { device: this, generation, id: message.id, operation: message.operation, requestedAt: message.requestedAt };
        this.world.revision++;
        const hold = this.world.holds.get(message.operation.name);
        if (hold && (!hold.deviceId || hold.deviceId === this.spec.id)
          && (!hold.matches || hold.matches(message.operation))) {
          if (hold.phase === 'delivery') {
            try { item.result = this.world.execute(this, item.operation, item.requestedAt); }
            catch (error) { this.world.fatals.push(error.stack ?? String(error)); }
          }
          this.world.held.push(item);
        } else this.world.respond(item);
        return;
      }
      if (message.type === 'cancel') {
        this.world.held = this.world.held.filter(item => !(item.device === this && item.generation === generation && item.id === message.id));
        this.world.revision++;
        return;
      }
      if (message.type === 'result') {
        const pending = this.pending.get(message.id);
        if (!pending) { this.world.fatals.push(`Unexpected result ${message.id}`); return; }
        this.pending.delete(message.id);
        clearRealTimeout(pending.timer);
        this.world.recordEvidence?.({ kind: 'result', deviceId: this.spec.id, generation, id: message.id,
          result: message.result, error: message.error });
        if (message.error) pending.reject(new Error(message.error));
        else pending.resolve(message.result);
        return;
      }
      this.world.fatals.push(`Unexpected child message ${message.type}`);
    });
    const bootTimeout = this.spec.mode === 'app' || this.spec.screen ? 60000 : 20000;
    await deadline(boot, bootTimeout, `Boot ${this.spec.id}`).catch(error => { throw new Error(`${error.message}: ${this.logs}`); });
  }
  command(command) {
    assert(this.child?.connected, `Device ${this.spec.id} is closed`);
    const id = ++this.nextCommand;
    this.world.recordEvidence?.({ kind: 'command', deviceId: this.spec.id, generation: this.generation, id, command });
    if (['perform', 'input', 'host', 'mount', 'advance', 'close'].includes(command.kind)) {
      this.world.recordInput?.({ deviceId: this.spec.id, platform: this.spec.platform, generation: this.generation, logicalTime: this.world.now, command: structuredClone(command) });
    }
    const result = new Promise((resolve, reject) => {
      const timer = realTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Device ${this.spec.id} ${command.kind} deadline: ${this.logs}`));
      }, 10000);
      this.pending.set(id, { resolve, reject, timer });
      this.child.send({ type: 'command', generation: this.generation, id, command });
    });
    this.pending.get(id).finished = result.then(() => undefined, () => undefined);
    return result;
  }
  async perform(name, input = {}) {
    if (name === 'group.observe') this.context = input.groupId;
    return this.command({ kind: 'perform', name, input });
  }
  input(input) { return this.command({ kind: 'input', input }); }
  gps(latitude, longitude, options = {}) { return this.input({ kind: 'gps', latitude, longitude, ...options }); }
  async observe() { this.world.check(); return this.command({ kind: 'observe' }); }
  async restart() {
    await this.dispose();
    await this.boot();
    if (this.context) await this.perform('group.observe', { groupId: this.context });
    await this.world.settle();
  }
  async dispose() {
    if (!this.child) return;
    const child = this.child;
    try {
      if (child.connected) {
        const pendingCommands = [...this.pending.values()].map(entry => entry.finished);
        const receipt = await this.command({ kind: 'close' });
        this.disposal = receipt;
        assert.equal(receipt.pending, 0, 'Unresolved SDK requests during disposal');
        await deadline(Promise.all(pendingCommands), 5000, `Pending commands during ${this.spec.id} disposal`);
        child.disconnect();
      }
      const exit = await deadline(this.exited, 5000, `Exit ${this.spec.id}`);
      assert.equal(exit.code, 0, this.logs);
      assert.equal((this.disposal?.fatal ?? []).length, 0, 'Sticky external failure');
    } finally {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill();
        await deadline(this.exited, 5000, `Kill ${this.spec.id}`);
      }
      this.child = null;
    }
  }
}

function deadline(promise, ms, description) {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => {
    timer = realTimeout(() => reject(new Error(`${description} deadline`)), ms);
  })]).finally(() => clearRealTimeout(timer));
}

module.exports = { World };
