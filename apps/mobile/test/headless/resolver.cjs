const fs = require('node:fs');
const path = require('node:path');
const { isMainThread, workerData } = require('node:worker_threads');
const spec = (!isMainThread && workerData?.spec) ? workerData.spec : JSON.parse(process.env.HITHER_HEADLESS_DEVICE || '{}');
const platform = spec.platform || 'ios';
const entries = new Map();
const resolveCache = new Map();
const resolvedPaths = new Set();
const caseKey = process.platform === 'win32' ? name => name.toLowerCase() : name => name;
const SRC_RE = /[\\/]src[\\/]|[\\/]App\.tsx$/;
const PLATFORM_EXTS = ['.ts', '.tsx', '.js', '.jsx'];

function readDir(directory) {
  let map = entries.get(directory);
  if (map === undefined) {
    map = new Map();
    try {
      for (const dirent of fs.readdirSync(directory, { withFileTypes: true })) {
        map.set(caseKey(dirent.name), dirent.isFile() || dirent.isSymbolicLink());
      }
    } catch {
      // Directory does not exist.
    }
    entries.set(directory, map);
  }
  return map;
}

function isFile(file) {
  return readDir(path.dirname(file)).get(caseKey(path.basename(file))) === true;
}

function resolveRelativeFast(basedir, request, extensions) {
  const target = path.resolve(basedir, request);
  const ext = path.extname(target);
  const stem = PLATFORM_EXTS.includes(ext) ? target.slice(0, -ext.length) : target;
  if (!/\.(ios|android|native)$/.test(stem)) {
    for (const suffix of [platform, 'native']) {
      for (const extension of PLATFORM_EXTS) {
        const direct = `${stem}.${suffix}${extension}`;
        if (isFile(direct)) return direct;
        const indexed = path.join(stem, `index.${suffix}${extension}`);
        if (isFile(indexed)) return indexed;
      }
    }
  }
  if (ext && isFile(target)) return target;
  for (const extension of extensions) {
    const direct = `${target}${extension}`;
    if (isFile(direct)) return direct;
  }
  for (const extension of extensions) {
    const indexed = path.join(target, `index${extension}`);
    if (isFile(indexed)) return indexed;
  }
  return null;
}

function resolve(request, options) {
  const cacheKey = `${options.basedir}\0${request}`;
  const cached = resolveCache.get(cacheKey);
  if (cached !== undefined) return cached;

  let resolved = null;
  if (request.startsWith('.') && !options.basedir.includes('node_modules')) {
    resolved = resolveRelativeFast(options.basedir, request, options.extensions);
  }
  if (!resolved) {
    resolved = options.defaultResolver(request, options);
  }
  resolveCache.set(cacheKey, resolved);
  if (SRC_RE.test(resolved) && !resolved.includes('node_modules')) {
    resolvedPaths.add(resolved);
  }
  return resolved;
}

resolve.getResolved = () => [...resolvedPaths];

module.exports = resolve;
