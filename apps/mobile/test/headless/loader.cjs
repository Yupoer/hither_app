const assert = require('node:assert/strict');
const { Buffer } = require('node:buffer');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');

const hash = value => crypto.createHash('sha256').update(value).digest('hex');
const fingerprint = filename => fs.existsSync(filename) ? hash(fs.readFileSync(filename)) : null;

exports.install = function install({ mobileRoot, precompiled, onCompiled }) {
  const originalLoad = Module._load;
  const originalResolve = Module._resolveFilename;
  const originalExtensions = new Map(Object.entries(Module._extensions));
  const actorConfigPath = path.join(mobileRoot, 'test/headless/actor.config.cjs');
  const actorConfig = require(actorConfigPath);
  const baseConfigPath = path.join(mobileRoot, 'jest.config.js');
  const resolvePlatform = require('./resolver.cjs');
  let cachedDefaultResolver;
  let cachedDefaults;
  const getDefaultResolver = () => (cachedDefaultResolver ??= require(path.join(path.dirname(require.resolve('jest-resolve')), 'defaultResolver.js')).default);
  const getDefaults = () => (cachedDefaults ??= require(path.join(path.dirname(require.resolve('jest-config')), 'Defaults.js')).default);
  const asset = require(path.join(mobileRoot, 'test/headless/asset.cjs'));
  const { ModernFakeTimers } = require('@jest/fake-timers');
  const sourceMapFiles = new Map();
  const sourceMaps = new Map();
  function readSourceMap(filename) {
    if (!sourceMaps.has(filename)) {
      const encoded = fs.readFileSync(sourceMapFiles.get(filename), 'utf8');
      sourceMaps.set(filename, encoded ? JSON.parse(Buffer.from(encoded, 'base64').toString('utf8')) : null);
    }
    return sourceMaps.get(filename);
  }
  require('source-map-support').install({
    environment: 'node',
    handleUncaughtExceptions: false,
    retrieveSourceMap: filename => {
      const map = sourceMapFiles.has(filename) ? readSourceMap(filename) : null;
      return map ? { url: filename, map } : null;
    },
  });

  const oxcRoot = path.dirname(require.resolve('oxc-transform/package.json'));
  const swcRoot = path.dirname(require.resolve('@swc/core/package.json'));
  const transformerPath = path.join(__dirname, '../../jest.transformer.oxc.js');
  const baseFingerprint = hash(JSON.stringify({
    mobileRoot,
    node: process.version,
    executable: process.execPath,
    inputs: [module.filename, path.join(__dirname, 'actor.cjs'), baseConfigPath, actorConfigPath,
      transformerPath, path.join(mobileRoot, 'package-lock.json'),
      path.join(oxcRoot, 'package.json'), path.join(swcRoot, 'package.json'),
      path.join(path.dirname(require.resolve('jest-config')), 'Defaults.js')].map(filename => [filename, fingerprint(filename)]),
  }));
  const cacheDirectory = path.join(mobileRoot, 'node_modules/.cache/hither-headless/compiled', baseFingerprint);
  let metadata = null;
  const metadataPath = path.join(cacheDirectory, 'metadata.json');
  try {
    metadata = JSON.parse(fs.readFileSync(metadataPath, 'utf8'));
  } catch {
    fs.mkdirSync(cacheDirectory, { recursive: true });
  }
  if (metadata && !metadata.inputs.every(input => fingerprint(input.filename) === input.hash)) metadata = null;
  let oxcHelper;

  function publish(filename, contents) {
    const temporary = `${filename}.${process.pid}.${crypto.randomUUID()}.tmp`;
    fs.writeFileSync(temporary, contents);
    try {
      fs.renameSync(temporary, filename);
    } catch (error) {
      if (error.code !== 'EPERM' || !fs.existsSync(filename)) throw error;
      fs.rmSync(temporary);
    }
  }

  function readTsConfigChain(root) {
    const inputs = [];
    let useDefineForClassFields;
    const seen = new Set();
    let current = path.join(root, 'tsconfig.json');
    while (current && !seen.has(current) && fs.existsSync(current)) {
      seen.add(current);
      const raw = fs.readFileSync(current, 'utf8');
      inputs.push({ filename: current, hash: hash(raw) });
      try {
        const parsed = JSON.parse(raw);
        if (useDefineForClassFields === undefined && typeof parsed?.compilerOptions?.useDefineForClassFields === 'boolean') {
          useDefineForClassFields = parsed.compilerOptions.useDefineForClassFields;
        }
        if (typeof parsed?.extends === 'string' && parsed.extends.startsWith('.')) {
          current = path.resolve(path.dirname(current), parsed.extends);
          if (!current.endsWith('.json')) current += '.json';
        } else {
          current = null;
        }
      } catch {
        current = null;
      }
    }
    return { inputs, useDefineForClassFields };
  }

  function initializeTransformer() {
    oxcHelper = require(transformerPath);
    assert(Object.values(actorConfig.transform).some(value => typeof value === 'string' && value.includes('jest.transformer.oxc')), 'Existing actor must use jest.transformer.oxc.js');
    const tsChain = readTsConfigChain(mobileRoot);
    metadata = {
      inputs: [
        ...[baseConfigPath, actorConfigPath, transformerPath].map(filename => ({ filename, hash: fingerprint(filename) })),
        ...tsChain.inputs,
      ],
      useDefineForClassFields: tsChain.useDefineForClassFields,
      version: 'oxc-v3',
    };
    metadata.signature = hash(JSON.stringify(metadata));
    publish(metadataPath, JSON.stringify(metadata, null, 2));
  }

  function compile(module, filename) {
    if (filename.includes(`${path.sep}node_modules${path.sep}`)) {
      return (originalExtensions.get(path.extname(filename)) ?? originalExtensions.get('.js'))(module, filename);
    }
    const cached = precompiled?.get(filename);
    if (cached) {
      sourceMapFiles.set(filename, cached.mapFile);
      module._compile(cached.code, filename);
      return;
    }
    const source = fs.readFileSync(filename, 'utf8');
    if (!metadata) initializeTransformer();
    const cacheKey = () => path.join(cacheDirectory, hash(JSON.stringify([metadata.signature, filename, source])));
    let cacheFile = cacheKey();
    let code;
    try {
      code = fs.readFileSync(`${cacheFile}.js`, 'utf8');
    } catch {
      if (!oxcHelper) initializeTransformer();
      fs.mkdirSync(cacheDirectory, { recursive: true });
      cacheFile = cacheKey();
      const output = oxcHelper.transformForHeadless(source, filename, {
        useDefineForClassFields: metadata.useDefineForClassFields,
      });
      code = output.code;
      const encodedMap = output.map ? Buffer.from(output.map, 'utf8').toString('base64') : '';
      // The map lands first so a published code file always has its map beside it.
      publish(`${cacheFile}.map`, encodedMap);
      publish(`${cacheFile}.js`, code);
    }
    const mapFile = `${cacheFile}.map`;
    sourceMapFiles.set(filename, mapFile);
    onCompiled?.(filename, { code, mapFile });
    module._compile(code, filename);
  }

  const factories = new Map();
  const mocks = new Map();
  const timerNames = ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'];
  const originalTimers = new Map(timerNames.map(name => [name, globalThis[name]]));
  const timerHost = Object.create(globalThis);
  for (const name of [...timerNames, 'setImmediate', 'clearImmediate', 'queueMicrotask', 'performance', 'process']) {
    Object.defineProperty(timerHost, name, { value: globalThis[name], writable: true, configurable: true, enumerable: true });
  }
  const fakeTimers = new ModernFakeTimers({ global: timerHost, config: { fakeTimers: actorConfig.fakeTimers ?? {} } });
  const jest = {
    doMock(name, factory) { factories.set(name, factory); return jest; },
    useFakeTimers(options) {
      fakeTimers.useFakeTimers(options);
      for (const name of timerNames) globalThis[name] = timerHost[name];
      return jest;
    },
    advanceTimersByTimeAsync: ms => fakeTimers.advanceTimersByTimeAsync(ms),
    getTimerCount: () => fakeTimers.getTimerCount(),
    clearAllTimers: () => fakeTimers.clearAllTimers(),
    useRealTimers() {
      fakeTimers.useRealTimers();
      for (const [name, value] of originalTimers) globalThis[name] = value;
      return jest;
    },
  };

  const extensions = (actorConfig.moduleFileExtensions ?? ['js', 'mjs', 'cjs', 'jsx', 'ts', 'tsx', 'json', 'node']).map(extension => `.${extension}`);
  const conditions = ['require', 'default', ...(actorConfig.testEnvironmentOptions?.customExportConditions ?? ['node', 'node-addons'])];
  // Jest's resolver lazily loads its own dependencies through Node.
  let resolving = false;
  Module._resolveFilename = function resolve(request, parent, isMain, options) {
    if (Module.isBuiltin(request) || resolving) return originalResolve.call(this, request, parent, isMain, options);
    const basedir = parent?.filename ? path.dirname(parent.filename) : mobileRoot;
    if (!request.startsWith('.') && !path.isAbsolute(request)) {
      resolving = true;
      try {
        return originalResolve.call(this, request, parent, isMain, options);
      } catch {
        // Fall through to Jest resolver for non-standard exports or extensions.
      } finally {
        resolving = false;
      }
    }
    resolving = true;
    try {
      return resolvePlatform(request, {
        basedir,
        extensions, conditions, rootDir: mobileRoot,
        paths: options?.paths ?? actorConfig.modulePaths,
        defaultResolver: (req, opts) => getDefaultResolver()(req, {
          ...opts,
          moduleDirectory: actorConfig.moduleDirectories ?? getDefaults().moduleDirectories,
        }),
      });
    } finally {
      resolving = false;
    }
  };
  Module._load = function load(request, parent, isMain) {
    if (factories.has(request)) {
      if (!mocks.has(request)) mocks.set(request, factories.get(request)());
      return mocks.get(request);
    }
    return originalLoad.call(this, request, parent, isMain);
  };
  for (const extension of ['.ts', '.tsx']) Module._extensions[extension] = compile;
  for (const extension of ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.ttf']) {
    Module._extensions[extension] = (module, filename) => module._compile(asset.process('', filename).code, filename);
  }

  return {
    jest,
    cleanup() {
      jest.useRealTimers();
      Module._load = originalLoad;
      Module._resolveFilename = originalResolve;
      for (const extension of ['.ts', '.tsx', '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ttf']) {
        if (originalExtensions.has(extension)) Module._extensions[extension] = originalExtensions.get(extension);
        else delete Module._extensions[extension];
      }
    },
  };
};
