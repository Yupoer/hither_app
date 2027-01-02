const oxc = require('oxc-transform');
const swc = require('@swc/core');
const crypto = require('node:crypto');
const babelJest = require('babel-jest').default || require('babel-jest');
const { resolveBabelOptions } = require('jest-expo/src/resolveBabelOptions');

const babelTransformer = babelJest.createTransformer(resolveBabelOptions(process.cwd()));
const FLOW_HEADER_RE = /@flow\b/;
const JEST_PARAM_SHADOW_RE = /\b(?:const|let)\s+(?:module|exports|require|__dirname|__filename|jest)\b/;
const NEEDS_CJS_OR_HOIST_RE = /\b(?:import|export)\b|\bjest\.(?:mock|unmock|doMock|dontMock|enableAutomock|disableAutomock)\s*\(/;

function langFor(sourcePath) {
  if (/\.tsx$/.test(sourcePath)) return 'tsx';
  if (/\.ts$|\.mts$|\.cts$/.test(sourcePath)) return 'ts';
  if (/\.jsx$/.test(sourcePath)) return 'jsx';
  return 'js';
}

function needsBabelFallback(sourceText, sourcePath) {
  if (sourcePath.includes('node_modules') && FLOW_HEADER_RE.test(sourceText.slice(0, 500))) {
    return 'flow';
  }
  if (JEST_PARAM_SHADOW_RE.test(sourceText)) {
    return 'shadow';
  }
  return null;
}

module.exports = {
  getCacheKey(sourceText, sourcePath, options) {
    if (needsBabelFallback(sourceText, sourcePath)) {
      return 'babel:' + babelTransformer.getCacheKey(sourceText, sourcePath, options);
    }
    return crypto
      .createHash('sha256')
      .update('oxc-v1:')
      .update(sourcePath)
      .update('\0')
      .update(sourceText)
      .digest('hex');
  },
  process(sourceText, sourcePath, options) {
    if (needsBabelFallback(sourceText, sourcePath)) {
      return babelTransformer.process(sourceText, sourcePath, options);
    }
    const lang = langFor(sourcePath);
    const oxcResult = oxc.transformSync(sourcePath, sourceText, {
      lang,
      jsx: lang === 'tsx' || lang === 'jsx' || lang === 'js' ? { runtime: 'automatic' } : undefined,
      target: 'es2022',
      sourcemap: false,
    });
    if (oxcResult.errors && oxcResult.errors.length > 0) {
      return babelTransformer.process(sourceText, sourcePath, options);
    }
    let code = oxcResult.code;
    if (NEEDS_CJS_OR_HOIST_RE.test(code)) {
      const cjsResult = swc.transformSync(code, {
        filename: sourcePath,
        jsc: {
          target: 'es2022',
          parser: { syntax: 'ecmascript' },
          transform: { hidden: { jest: true } },
        },
        module: { type: 'commonjs' },
        sourceMaps: false,
      });
      code = cjsResult.code;
    }
    return { code };
  },
};
