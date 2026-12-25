const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const NATIVE_GLASS = ['GlassView', 'NativeD6SurfaceView', 'glassEffect'];

const sources = (directory) => fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
  const file = path.join(directory, entry.name);
  if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sources(file);
  return entry.name.endsWith('.tsx') ? [file] : [];
});

const references = (root) => {
  const names = new Set();
  const visit = (node) => {
    if (ts.isTypeNode(node)) return;
    if (ts.isIdentifier(node)) names.add(node.text);
    if (ts.isStringLiteral(node) && /^glass(Prominent)?$/.test(node.text)) names.add('glassEffect');
    ts.forEachChild(node, visit);
  };
  ts.forEachChild(root, visit);
  return names;
};

module.exports = function glassComponents(directory) {
  const components = [];
  for (const file of sources(directory)) {
    const { statements } = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
    for (const statement of statements) {
      const declarations = ts.isVariableStatement(statement) ? statement.declarationList.declarations
        : ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement) ? [statement] : [];
      for (const declaration of declarations) {
        const name = declaration.name?.getText();
        if (/^[A-Z]\w*[a-z]/.test(name)) components.push([name, references(declaration)]);
      }
    }
  }
  const glass = new Set(NATIVE_GLASS);
  for (let size = 0; size !== glass.size;) {
    size = glass.size;
    for (const [name, used] of components) {
      if (!glass.has(name) && [...used].some(reference => glass.has(reference))) glass.add(name);
    }
  }
  return glass;
};
