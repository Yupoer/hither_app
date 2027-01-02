const oxc = require('oxc-transform');
const swc = require('@swc/core');
const crypto = require('node:crypto');
const babelJest = require('babel-jest').default || require('babel-jest');
const { resolveBabelOptions } = require('jest-expo/src/resolveBabelOptions');

let babelTransformer;
function getBabelTransformer() {
  if (!babelTransformer) {
    babelTransformer = babelJest.createTransformer(resolveBabelOptions(process.cwd()));
  }
  return babelTransformer;
}

let ts;
function getTypeScript() {
  if (!ts) ts = require('typescript');
  return ts;
}

const FLOW_HEADER_RE = /@flow\b/;
const JEST_PARAM_SHADOW_RE = /\b(?:const|let)\s+(?:module|exports|require|__dirname|__filename|jest)\b/;
const NEEDS_CJS_OR_HOIST_RE = /\b(?:import|export)\b|\bjest\.(?:mock|unmock|doMock|dontMock|enableAutomock|disableAutomock)\s*\(/;
const TEST_WITH_JEST_MOCK_RE = /\bjest\.(?:mock|doMock)\s*\(/;
const SWC_EXPORT_HELPER_RE = /function _export\(target, all\) \{\s*for\(var name in all\)Object\.defineProperty\(target, name, \{\s*enumerable: true,/g;
const SWC_EXPORT_HELPER_REPLACE = 'function _export(target, all) { for(var name in all)Object.defineProperty(target, name, { enumerable: true, configurable: true,';
const SWC_EXPORT_SINGLE_RE = /Object\.defineProperty\(exports, (["'][^"']+["']), \{\s*enumerable: true,/g;

function makeExportsConfigurable(code) {
  return code
    .replace(SWC_EXPORT_HELPER_RE, SWC_EXPORT_HELPER_REPLACE)
    .replace(SWC_EXPORT_SINGLE_RE, 'Object.defineProperty(exports, $1, { enumerable: true, configurable: true,');
}

function langFor(sourcePath) {
  if (/\.tsx$/.test(sourcePath)) return 'tsx';
  if (/\.ts$|\.mts$|\.cts$/.test(sourcePath)) return 'ts';
  if (/\.jsx$/.test(sourcePath)) return 'jsx';
  return 'js';
}

function isTsTestWithMock(sourceText, sourcePath) {
  return (
    /\.test\.tsx?$/.test(sourcePath) &&
    TEST_WITH_JEST_MOCK_RE.test(sourceText) &&
    /^import\b/m.test(sourceText)
  );
}

function needsBabelFallback(sourceText, sourcePath) {
  if (!sourcePath.includes('node_modules')) {
    return false;
  }
  return FLOW_HEADER_RE.test(sourceText.slice(0, 500)) || JEST_PARAM_SHADOW_RE.test(sourceText);
}

function transpileWithTs(sourceText, sourcePath, instrument) {
  const typescript = getTypeScript();
  const out = typescript.transpileModule(sourceText, {
    fileName: sourcePath,
    compilerOptions: {
      module: typescript.ModuleKind.CommonJS,
      target: typescript.ScriptTarget.ES2022,
      jsx: typescript.JsxEmit.ReactJSX,
      esModuleInterop: true,
      isolatedModules: true,
      sourceMap: false,
      inlineSourceMap: Boolean(instrument),
    },
  });
  // Hoist jest.mock() without reordering ts-jest's in-place require() calls.
  const hoisted = swc.transformSync(out.outputText, {
    filename: sourcePath,
    jsc: {
      target: 'es2022',
      parser: { syntax: 'ecmascript' },
      transform: { hidden: { jest: true } },
    },
    sourceMaps: false,
  });
  return { code: hoisted.code };
}

function transformWithOxc(sourceText, sourcePath, withMap, extra = {}) {
  const lang = langFor(sourcePath);
  const oxcResult = oxc.transformSync(sourcePath, sourceText, {
    lang,
    jsx: lang === 'tsx' || lang === 'jsx' || lang === 'js' ? { runtime: 'automatic' } : undefined,
    target: 'es2022',
    sourcemap: Boolean(withMap),
    ...(extra.useDefineForClassFields === false
      ? {
          assumptions: { setPublicClassFields: true },
          typescript: { removeClassFieldsWithoutInitializer: true },
        }
      : {}),
  });
  if (oxcResult.errors && oxcResult.errors.length > 0) {
    return null;
  }
  let code = oxcResult.code;
  let map = oxcResult.map ? JSON.stringify(oxcResult.map) : undefined;
  if (NEEDS_CJS_OR_HOIST_RE.test(code)) {
    const cjsResult = swc.transformSync(code, {
      filename: sourcePath,
      jsc: {
        target: 'es2022',
        parser: { syntax: 'ecmascript' },
        transform: { hidden: { jest: true } },
      },
      module: { type: 'commonjs' },
      inputSourceMap: withMap ? map : undefined,
      sourceMaps: Boolean(withMap),
    });
    code = makeExportsConfigurable(cjsResult.code);
    map = cjsResult.map || map;
  }
  return { code, map };
}

function transformForHeadless(sourceText, sourcePath, extra) {
  const result = transformWithOxc(sourceText, sourcePath, true, extra);
  if (!result) {
    throw new Error(`oxc-transform failed on ${sourcePath}`);
  }
  return result;
}

module.exports = {
  transformForHeadless,
  getCacheKey(sourceText, sourcePath, options) {
    if (needsBabelFallback(sourceText, sourcePath)) {
      return 'babel:' + getBabelTransformer().getCacheKey(sourceText, sourcePath, options);
    }
    const mode = isTsTestWithMock(sourceText, sourcePath) ? 'ts-mock:' : 'oxc-v2:';
    return crypto
      .createHash('sha256')
      .update(mode)
      .update(options && options.instrument ? 'cov:' : 'plain:')
      .update(sourcePath)
      .update('\0')
      .update(sourceText)
      .digest('hex');
  },
  process(sourceText, sourcePath, options) {
    if (needsBabelFallback(sourceText, sourcePath)) {
      return getBabelTransformer().process(sourceText, sourcePath, options);
    }
    const instrument = Boolean(options && options.instrument);
    // Preserve ts-jest's in-place CommonJS require() order for Node test files
    // that declare mock bindings before jest.mock() and import SUT afterward.
    const isNodeConfig = Boolean(
      options &&
        options.config &&
        Array.isArray(options.config.setupFilesAfterEnv) &&
        options.config.setupFilesAfterEnv.some((file) => file.includes('jest.setup.node')),
    );
    if (isTsTestWithMock(sourceText, sourcePath) && isNodeConfig) {
      return transpileWithTs(sourceText, sourcePath, instrument);
    }
    const result = transformWithOxc(sourceText, sourcePath, instrument);
    if (!result) {
      return getBabelTransformer().process(sourceText, sourcePath, options);
    }
    return result;
  },
};
