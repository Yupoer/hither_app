#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  functionKey,
  lex as lexSql,
  parseCreateFunction,
  readMigrations,
} from '../supabase/scripts/function-source-of-truth.mjs';

const RPC_WRAPPER_FILES = new Set([
  'apps/mobile/src/api/instrumentedSupabase.ts',
]);

function walkFiles(dir, accept, out = []) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '__tests__' || entry.name === '__mocks__' || entry.name.startsWith('.git')) {
      continue;
    }
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, accept, out);
    else if (accept(full)) out.push(full);
  }
  return out.sort();
}

function splitTopLevelSql(text) {
  const parts = [];
  let depth = 0;
  let last = 0;
  for (const token of lexSql(text)) {
    if (token.type !== 'op') continue;
    if (token.value === '(') depth += 1;
    else if (token.value === ')') depth -= 1;
    else if (token.value === ',' && depth === 0) {
      parts.push(text.slice(last, token.start));
      last = token.end;
    }
  }
  parts.push(text.slice(last));
  return parts.map(part => part.trim()).filter(Boolean);
}

function parseSqlParams(argList) {
  const params = [];
  for (const raw of splitTopLevelSql(argList)) {
    const hasDefault = /\s+(?:default\b|=)/i.test(raw);
    const withoutDefault = raw.replace(/\s+(?:default\b|=)[\s\S]*$/i, '').trim();
    let words = withoutDefault.split(/\s+/);
    let mode = 'in';
    if (['in', 'out', 'inout', 'variadic'].includes(words[0].toLowerCase())) {
      mode = words[0].toLowerCase();
      words = words.slice(1);
    }
    if (mode === 'out') continue;
    const name = words[0].replace(/^"|"$/g, '').toLowerCase();
    params.push({ name, hasDefault });
  }
  return params;
}

function splitSqlStatements(sql) {
  const statements = [];
  let current = [];
  for (const token of lexSql(sql)) {
    if (token.type === 'op' && token.value === ';') {
      if (current.length) statements.push({ tokens: current, text: sql.slice(current[0].start, token.start) });
      current = [];
    } else {
      current.push(token);
    }
  }
  if (current.length) statements.push({ tokens: current, text: sql.slice(current[0].start) });
  return statements;
}

export function parseSqlCatalog(migrations) {
  const catalog = new Map();
  for (const { name, sql } of migrations) {
    for (const statement of splitSqlStatements(sql)) {
      const head = statement.tokens[0]?.type === 'ident' ? statement.tokens[0].value : null;
      if (head === 'create') {
        const fn = parseCreateFunction(statement.text);
        if (!fn) continue;
        const schema = fn.name.includes('.') ? fn.name.split('.')[0] : 'public';
        const bare = fn.name.includes('.') ? fn.name.split('.').pop() : fn.name;
        if (schema !== 'public') continue;
        if (!catalog.has(bare)) catalog.set(bare, new Map());
        catalog.get(bare).set(fn.key, { file: name, params: parseSqlParams(fn.argList) });
      } else if (head === 'drop') {
        let fnIdx = statement.tokens.findIndex(token => token.type === 'ident' && token.value === 'function');
        if (fnIdx < 0) continue;
        if (statement.tokens[fnIdx + 1]?.value === 'if' && statement.tokens[fnIdx + 2]?.value === 'exists') {
          fnIdx += 2;
        }
        const fnNameTok = statement.tokens[fnIdx + 1];
        if (!fnNameTok || statement.tokens[fnIdx + 2]?.value !== '(') continue;
        let depth = 0;
        let close = -1;
        for (let i = fnIdx + 2; i < statement.tokens.length; i += 1) {
          if (statement.tokens[i].type === 'op' && statement.tokens[i].value === '(') depth += 1;
          else if (statement.tokens[i].type === 'op' && statement.tokens[i].value === ')' && --depth === 0) {
            close = i;
            break;
          }
        }
        if (close < 0) continue;
        const argList = sql.slice(statement.tokens[fnIdx + 2].end, statement.tokens[close].start);
        const key = functionKey(fnNameTok.value, argList);
        const bare = fnNameTok.value.includes('.') ? fnNameTok.value.split('.').pop() : fnNameTok.value;
        catalog.get(bare)?.delete(key);
        if (catalog.get(bare)?.size === 0) catalog.delete(bare);
      }
    }
  }
  return catalog;
}

const REGEX_PREV_KEYWORDS = new Set([
  'return', 'throw', 'case', 'in', 'of', 'typeof', 'void', 'delete', 'new', 'await', 'yield',
]);

function tokenizeJs(src) {
  const tokens = [];
  let i = 0;
  let line = 1;
  const push = (type, value, startLine) => tokens.push({ type, value, line: startLine });
  const canStartRegex = () => {
    const prev = tokens[tokens.length - 1];
    if (!prev) return true;
    if (prev.type === 'ident') return REGEX_PREV_KEYWORDS.has(prev.value);
    if (prev.type === 'punc') return ![']', ')', '++', '--'].includes(prev.value);
    return false;
  };
  while (i < src.length) {
    const c = src[i];
    if (c === '\n') { line += 1; i += 1; continue; }
    if (c === '\r' || c === ' ' || c === '\t' || c === '\f' || c === '\v' || c === '\ufeff') { i += 1; continue; }
    if (c === '/' && src[i + 1] === '/') {
      i += 2;
      while (i < src.length && src[i] !== '\n') i += 1;
      continue;
    }
    if (c === '/' && src[i + 1] === '*') {
      i += 2;
      while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) {
        if (src[i] === '\n') line += 1;
        i += 1;
      }
      i += 2;
      continue;
    }
    if (c === '/' && canStartRegex()) {
      const startLine = line;
      i += 1;
      let inClass = false;
      while (i < src.length) {
        const ch = src[i];
        if (ch === '\\') { i += 2; continue; }
        if (ch === '[') inClass = true;
        else if (ch === ']') inClass = false;
        else if (ch === '/' && !inClass) { i += 1; break; }
        else if (ch === '\n') break;
        i += 1;
      }
      while (i < src.length && /[a-z]/i.test(src[i])) i += 1;
      push('regex', '/', startLine);
      continue;
    }
    if (c === "'" || c === '"') {
      const startLine = line;
      const quote = c;
      i += 1;
      let value = '';
      while (i < src.length && src[i] !== quote) {
        if (src[i] === '\\') {
          i += 1;
          if (src[i] === '\n') line += 1;
          value += src[i] ?? '';
          i += 1;
        } else {
          if (src[i] === '\n') line += 1;
          value += src[i];
          i += 1;
        }
      }
      i += 1;
      push('str', value, startLine);
      continue;
    }
    if (c === '`') {
      const startLine = line;
      i += 1;
      let value = '';
      let hasExpr = false;
      while (i < src.length && src[i] !== '`') {
        if (src[i] === '\\') {
          i += 1;
          if (src[i] === '\n') line += 1;
          value += src[i] ?? '';
          i += 1;
        } else if (src[i] === '$' && src[i + 1] === '{') {
          hasExpr = true;
          i += 2;
          let depth = 1;
          while (i < src.length && depth > 0) {
            if (src[i] === '\n') line += 1;
            if (src[i] === '{') depth += 1;
            else if (src[i] === '}') depth -= 1;
            else if (src[i] === "'" || src[i] === '"') {
              const q = src[i++];
              while (i < src.length && src[i] !== q) {
                if (src[i] === '\\') i += 1;
                if (src[i] === '\n') line += 1;
                i += 1;
              }
            }
            i += 1;
          }
        } else {
          if (src[i] === '\n') line += 1;
          value += src[i];
          i += 1;
        }
      }
      i += 1;
      push(hasExpr ? 'template' : 'str', value, startLine);
      continue;
    }
    if (/[A-Za-z_$]/.test(c)) {
      const startLine = line;
      let end = i + 1;
      while (end < src.length && /[A-Za-z0-9_$]/.test(src[end])) end += 1;
      push('ident', src.slice(i, end), startLine);
      i = end;
      continue;
    }
    if (/[0-9]/.test(c)) {
      const startLine = line;
      let end = i + 1;
      while (end < src.length && /[0-9a-zA-Z_.]/.test(src[end])) end += 1;
      push('num', src.slice(i, end), startLine);
      i = end;
      continue;
    }
    const three = src.slice(i, i + 3);
    const two = src.slice(i, i + 2);
    const punc = three === '...' ? three
      : ['?.', '=>', '==', '!=', '<=', '>=', '&&', '||', '??', '++', '--'].includes(two) ? two
      : c;
    push('punc', punc, line);
    i += punc.length;
  }
  return tokens;
}

function findMatching(tokens, openIndex, openChar, closeChar) {
  let depth = 0;
  for (let i = openIndex; i < tokens.length; i += 1) {
    if (tokens[i].type === 'punc' && tokens[i].value === openChar) depth += 1;
    else if (tokens[i].type === 'punc' && tokens[i].value === closeChar && --depth === 0) return i;
  }
  return -1;
}

function splitTopLevelTokens(slice) {
  const args = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < slice.length; i += 1) {
    const t = slice[i];
    if (t.type === 'punc') {
      if (t.value === '(' || t.value === '{' || t.value === '[') depth += 1;
      else if (t.value === ')' || t.value === '}' || t.value === ']') depth -= 1;
      else if (t.value === ',' && depth === 0) {
        args.push(slice.slice(start, i));
        start = i + 1;
      }
    }
  }
  if (start < slice.length) args.push(slice.slice(start));
  return args.filter(arg => arg.length > 0);
}

function stripParens(slice) {
  let out = slice;
  while (out.length >= 2 && out[0].type === 'punc' && out[0].value === '('
    && findMatching(out, 0, '(', ')') === out.length - 1) {
    out = out.slice(1, -1);
  }
  return out;
}

function splitTernary(slice) {
  const clean = stripParens(slice);
  let depth = 0;
  let qIndex = -1;
  let qDepth = 0;
  for (let i = 0; i < clean.length; i += 1) {
    const t = clean[i];
    if (t.type === 'punc') {
      if (t.value === '(' || t.value === '{' || t.value === '[') depth += 1;
      else if (t.value === ')' || t.value === '}' || t.value === ']') depth -= 1;
      else if (depth === 0 && t.value === '?') {
        if (qIndex < 0) qIndex = i;
        else qDepth += 1;
      } else if (depth === 0 && t.value === ':' && qIndex >= 0) {
        if (qDepth === 0) {
          return {
            whenTrue: clean.slice(qIndex + 1, i),
            whenFalse: clean.slice(i + 1),
          };
        }
        qDepth -= 1;
      }
    }
  }
  return null;
}

function parseObjectKeys(slice) {
  const clean = stripParens(slice);
  if (!clean.length) return { kind: 'none', keys: [] };
  if (clean[0].type !== 'punc' || clean[0].value !== '{') return { kind: 'dynamic', keys: [] };
  const close = findMatching(clean, 0, '{', '}');
  if (close !== clean.length - 1) return { kind: 'dynamic', keys: [] };
  const props = splitTopLevelTokens(clean.slice(1, -1));
  let hasSpread = false;
  const keys = [];
  for (const prop of props) {
    if (!prop.length) continue;
    if (prop[0].type === 'punc' && prop[0].value === '...') {
      hasSpread = true;
      continue;
    }
    if (prop[0].type === 'ident' || prop[0].type === 'str') {
      keys.push(prop[0].value);
    } else {
      hasSpread = true;
    }
  }
  return { kind: hasSpread ? 'partial' : 'exact', keys };
}

function extractNameBranches(slice, bindings) {
  const clean = stripParens(slice);
  if (clean.length === 1 && clean[0].type === 'str') return [clean[0].value];
  const ternary = splitTernary(clean);
  if (ternary) {
    const a = extractNameBranches(ternary.whenTrue, bindings);
    const b = extractNameBranches(ternary.whenFalse, bindings);
    return a && b ? [...a, ...b] : null;
  }
  if (clean.length === 1 && clean[0].type === 'ident') {
    const name = clean[0].value;
    const binding = bindings.get(name);
    if (!binding) return null;
    if (binding.kind === 'union') return binding.literals;
    const next = new Map(bindings);
    next.delete(name);
    return extractNameBranches(binding.tokens, next);
  }
  return null;
}

function extractArgBranches(slice, bindings) {
  if (!slice || slice.length === 0) return [{ kind: 'none', keys: [] }];
  const clean = stripParens(slice);
  const ternary = splitTernary(clean);
  if (ternary) {
    return [
      ...extractArgBranches(ternary.whenTrue, bindings),
      ...extractArgBranches(ternary.whenFalse, bindings),
    ];
  }
  if (clean.length === 1 && clean[0].type === 'ident') {
    const binding = bindings.get(clean[0].value);
    if (binding?.kind === 'expr') {
      const next = new Map(bindings);
      next.delete(clean[0].value);
      return extractArgBranches(binding.tokens, next);
    }
  }
  return [parseObjectKeys(clean)];
}

function collectLocalBindings(tokens, upToIndex) {
  const bindings = new Map();
  for (let i = 0; i < upToIndex; i += 1) {
    const t = tokens[i];
    if (t.type === 'ident' && (t.value === 'const' || t.value === 'let')
      && tokens[i + 1]?.type === 'ident') {
      const varName = tokens[i + 1].value;
      let eq = i + 2;
      if (tokens[eq]?.type === 'punc' && tokens[eq].value === ':') {
        let depth = 0;
        eq += 1;
        while (eq < upToIndex) {
          const cur = tokens[eq];
          if (cur.type === 'punc' && (cur.value === '(' || cur.value === '{' || cur.value === '[')) depth += 1;
          else if (cur.type === 'punc' && (cur.value === ')' || cur.value === '}' || cur.value === ']')) depth -= 1;
          else if (depth === 0 && cur.type === 'punc' && cur.value === '=') break;
          eq += 1;
        }
      }
      if (tokens[eq]?.type === 'punc' && tokens[eq].value === '=') {
        let end = eq + 1;
        let depth = 0;
        while (end < upToIndex) {
          const cur = tokens[end];
          if (cur.type === 'punc') {
            if (cur.value === '(' || cur.value === '{' || cur.value === '[') depth += 1;
            else if (cur.value === ')' || cur.value === '}' || cur.value === ']') {
              if (depth === 0) break;
              depth -= 1;
            } else if (depth === 0 && cur.value === ';') break;
          }
          end += 1;
        }
        bindings.set(varName, { kind: 'expr', tokens: tokens.slice(eq + 1, end) });
      }
    }
    if (t.type === 'ident' && tokens[i + 1]?.type === 'punc' && tokens[i + 1].value === ':'
      && tokens[i + 2]?.type === 'str') {
      const literals = [tokens[i + 2].value];
      let j = i + 3;
      while (tokens[j]?.type === 'punc' && tokens[j].value === '|' && tokens[j + 1]?.type === 'str') {
        literals.push(tokens[j + 1].value);
        j += 2;
      }
      if (tokens[j]?.type === 'punc' && (tokens[j].value === ',' || tokens[j].value === ')')) {
        bindings.set(t.value, { kind: 'union', literals });
      }
    }
  }
  return bindings;
}

export function scanRpcCalls(text, file) {
  const tokens = tokenizeJs(text);
  const calls = [];
  for (let i = 1; i < tokens.length - 1; i += 1) {
    if (tokens[i].type === 'ident' && tokens[i].value === 'rpc'
      && tokens[i - 1].type === 'punc' && (tokens[i - 1].value === '.' || tokens[i - 1].value === '?.')
      && tokens[i + 1].type === 'punc' && tokens[i + 1].value === '(') {
      const close = findMatching(tokens, i + 1, '(', ')');
      if (close < 0) continue;
      const args = splitTopLevelTokens(tokens.slice(i + 2, close));
      if (!args.length) continue;
      const bindings = collectLocalBindings(tokens, i);
      const names = extractNameBranches(args[0], bindings);
      const argBranches = extractArgBranches(args[1], bindings);
      calls.push({
        file,
        line: tokens[i].line,
        names,
        argBranches,
      });
    }
  }
  return calls;
}

function matchesOverload(overload, argSpec) {
  const allowed = new Set(overload.params.map(param => param.name));
  if (argSpec.kind === 'dynamic') return true;
  if (argSpec.kind === 'partial') {
    return argSpec.keys.every(key => allowed.has(key));
  }
  const required = overload.params.filter(param => !param.hasDefault).map(param => param.name);
  return argSpec.keys.every(key => allowed.has(key))
    && required.every(req => argSpec.keys.includes(req));
}

function formatOverloads(overloads) {
  return [...overloads.values()]
    .map(({ params }) => `(${params.map(p => (p.hasDefault ? `${p.name}?` : p.name)).join(', ')})`)
    .join(' | ');
}

export function checkRpcContracts(root) {
  const failures = [];
  const migrationsDir = join(root, 'supabase/migrations');
  if (!existsSync(migrationsDir)) {
    return { failures: ['supabase/migrations directory not found'], checkedCalls: 0, sqlFunctions: 0 };
  }
  const catalog = parseSqlCatalog(readMigrations(migrationsDir));
  const files = [
    ...walkFiles(join(root, 'apps/mobile/src'), file => /\.[cm]?tsx?$/.test(file) && !file.endsWith('.d.ts')),
    ...walkFiles(join(root, 'supabase/functions'), file => /\.ts$/.test(file) && !file.endsWith('_test.ts')),
  ];
  let checkedCalls = 0;

  for (const file of files) {
    const rel = relative(root, file).replace(/\\/g, '/');
    if (RPC_WRAPPER_FILES.has(rel)) continue;
    const text = readFileSync(file, 'utf8');
    for (const call of scanRpcCalls(text, rel)) {
      checkedCalls += 1;
      if (!call.names || call.names.length === 0) {
        failures.push(`${rel}:${call.line}: .rpc() name must be a static string literal or string-literal union so SQL contract sync can verify it.`);
        continue;
      }
      const paired = call.argBranches.length === call.names.length;
      call.names.forEach((rpcName, index) => {
        const overloads = catalog.get(rpcName);
        if (!overloads || overloads.size === 0) {
          failures.push(`${rel}:${call.line}: RPC '${rpcName}' is not defined as a live public function in supabase/migrations/.`);
          return;
        }
        const specs = paired ? [call.argBranches[index]] : call.argBranches;
        for (const spec of specs) {
          if (![...overloads.values()].some(overload => matchesOverload(overload, spec))) {
            failures.push(
              `${rel}:${call.line}: RPC '${rpcName}' arguments [${spec.keys.join(', ')}] do not match SQL signature ${formatOverloads(overloads)}.`,
            );
          }
        }
      });
    }
  }

  if (checkedCalls === 0) {
    failures.push('check-supabase-contracts: found 0 .rpc() calls; update scanner paths if client/function layout moved.');
  }
  return { failures, checkedCalls, sqlFunctions: catalog.size };
}

function parseTomlSections(text) {
  const sections = new Map();
  let current = '';
  sections.set(current, []);
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    const stripped = lines[i].replace(/#.*$/, '').trim();
    if (!stripped) continue;
    const header = /^\[([^\]]+)\]$/.exec(stripped);
    if (header) {
      current = header[1].trim();
      if (!sections.has(current)) sections.set(current, []);
      continue;
    }
    const kv = /^([A-Za-z0-9_]+)\s*=\s*(.+)$/.exec(stripped);
    if (kv) {
      sections.get(current).push({ key: kv[1], value: kv[2].trim(), line: i + 1 });
    }
  }
  return sections;
}

function tomlValue(sections, sectionName, key) {
  const entries = sections.get(sectionName) ?? [];
  return entries.find(entry => entry.key === key) ?? null;
}

function parseTomlStringArray(rawValue) {
  return [...rawValue.matchAll(/"([^"]+)"/g)].map(match => match[1]);
}

function readRequired(root, relPath, failures) {
  const full = join(root, relPath);
  if (!existsSync(full)) {
    failures.push(`${relPath}: required contract file is missing.`);
    return null;
  }
  return readFileSync(full, 'utf8');
}

export function checkAuthConfigSync(root) {
  const failures = [];
  const configToml = readRequired(root, 'supabase/config.toml', failures);
  const authScript = readRequired(root, 'scripts/configure-supabase-auth.ps1', failures);
  const appConfig = readRequired(root, 'apps/mobile/app.config.ts', failures);
  const appJsonRaw = readRequired(root, 'apps/mobile/app.json', failures);
  const infoPlist = readRequired(root, 'apps/mobile/ios/Hither/Info.plist', failures);
  const entitlements = readRequired(root, 'apps/mobile/ios/Hither/Hither.entitlements', failures);
  const callbacksTs = readRequired(root, 'apps/mobile/src/auth/callbacks.ts', failures);

  if (failures.length) return { failures };

  const sections = parseTomlSections(configToml);

  const manualLinking = tomlValue(sections, 'auth', 'enable_manual_linking');
  if (manualLinking?.value !== 'true') {
    failures.push(
      `supabase/config.toml:${manualLinking?.line ?? 1}: [auth].enable_manual_linking must be true because mobile calls linkIdentity for guest upgrades.`,
    );
  }

  if (!/security_manual_linking_enabled\s*=\s*\$true/.test(authScript)) {
    failures.push('scripts/configure-supabase-auth.ps1: PATCH body must set security_manual_linking_enabled = $true.');
  }
  if (!/\$verified\.security_manual_linking_enabled\s*-ne\s*\$true/.test(authScript)) {
    failures.push('scripts/configure-supabase-auth.ps1: read-back check must verify $verified.security_manual_linking_enabled.');
  }

  for (const [sectionName, entries] of sections.entries()) {
    if (!sectionName.startsWith('auth.external.')) continue;
    const skipNonce = entries.find(entry => entry.key === 'skip_nonce_check');
    if (skipNonce?.value === 'true') {
      failures.push(
        `supabase/config.toml:${skipNonce.line}: [${sectionName}].skip_nonce_check must stay false so OIDC nonce verification stays enforced.`,
      );
    }
  }

  const iosClientIdMatch = /defaultGoogleIosClientId\s*=\s*['"]([^'"]+)['"]/.exec(appConfig);
  const iosSchemeMatch = /defaultGoogleIosUrlScheme\s*=\s*['"]([^'"]+)['"]/.exec(appConfig);
  if (!iosClientIdMatch || !iosSchemeMatch) {
    failures.push('apps/mobile/app.config.ts: missing defaultGoogleIosClientId or defaultGoogleIosUrlScheme.');
  } else {
    const clientId = iosClientIdMatch[1];
    const scheme = iosSchemeMatch[1];
    const idPrefix = clientId.replace(/\.apps\.googleusercontent\.com$/, '');
    const expectedScheme = `com.googleusercontent.apps.${idPrefix}`;
    if (scheme !== expectedScheme) {
      failures.push(
        `apps/mobile/app.config.ts: defaultGoogleIosUrlScheme (${scheme}) does not match reversed defaultGoogleIosClientId (${expectedScheme}).`,
      );
    }
    const appJson = JSON.parse(appJsonRaw);
    const jsonSchemes = (appJson.expo?.ios?.infoPlist?.CFBundleURLTypes ?? [])
      .flatMap(entry => entry.CFBundleURLSchemes ?? []);
    if (!jsonSchemes.includes(scheme)) {
      failures.push(`apps/mobile/app.json: CFBundleURLSchemes is missing Google iOS scheme '${scheme}'.`);
    }
    if (!infoPlist.includes(`<string>${scheme}</string>`)) {
      failures.push(`apps/mobile/ios/Hither/Info.plist: CFBundleURLSchemes is missing Google iOS scheme '${scheme}'.`);
    }
  }

  if (!/EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID/.test(authScript) || !/external_google_additional_client_ids/.test(authScript)) {
    failures.push(
      'scripts/configure-supabase-auth.ps1: must sync EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID into external_google_additional_client_ids.',
    );
  }

  const appOriginMatch = /EXPO_PUBLIC_AUTH_CALLBACK_ORIGIN\s*\?\?\s*['"](https:\/\/[^'"]+)['"]/.exec(appConfig);
  const callbackOriginMatch = /EXPO_PUBLIC_AUTH_CALLBACK_ORIGIN\s*\?\?\s*['"](https:\/\/[^'"]+)['"]/.exec(callbacksTs);
  if (!appOriginMatch || !callbackOriginMatch) {
    failures.push('Auth callback default origin missing in apps/mobile/app.config.ts or apps/mobile/src/auth/callbacks.ts.');
  } else if (appOriginMatch[1] !== callbackOriginMatch[1]) {
    failures.push(
      `Auth callback origin drift: app.config.ts uses '${appOriginMatch[1]}' while callbacks.ts uses '${callbackOriginMatch[1]}'.`,
    );
  } else {
    const defaultHost = new URL(appOriginMatch[1]).hostname;
    const legacyMatch = /LEGACY_AUTH_HOSTS\s*=\s*\[([^\]]*)\]/.exec(appConfig);
    const legacyHosts = legacyMatch
      ? [...legacyMatch[1].matchAll(/['"]([^'"]+)['"]/g)].map(match => match[1])
      : [];
    const claimedHosts = [...new Set([defaultHost, ...legacyHosts])];
    const redirectsEntry = tomlValue(sections, 'auth', 'additional_redirect_urls');
    const redirectUrls = redirectsEntry ? parseTomlStringArray(redirectsEntry.value) : [];

    for (const host of claimedHosts) {
      for (const suffix of ['/auth/callback?state=*', '/auth/recovery?state=*']) {
        const expectedUrl = `https://${host}${suffix}`;
        if (!redirectUrls.includes(expectedUrl)) {
          failures.push(
            `supabase/config.toml:${redirectsEntry?.line ?? 1}: [auth].additional_redirect_urls is missing '${expectedUrl}'.`,
          );
        }
      }
      const expectedApplink = `applinks:${host}`;
      if (!entitlements.includes(`<string>${expectedApplink}</string>`)) {
        failures.push(
          `apps/mobile/ios/Hither/Hither.entitlements: com.apple.developer.associated-domains is missing '${expectedApplink}'.`,
        );
      }
    }
  }

  for (const requiredPattern of [
    ['/auth/callback?state=*', 'callback redirect allow-list'],
    ['/auth/recovery?state=*', 'recovery redirect allow-list'],
  ]) {
    if (!authScript.includes(requiredPattern[0])) {
      failures.push(`scripts/configure-supabase-auth.ps1: missing ${requiredPattern[1]} (${requiredPattern[0]}).`);
    }
  }

  const functionsDir = join(root, 'supabase/functions');
  if (existsSync(functionsDir)) {
    const actualFns = readdirSync(functionsDir)
      .filter(name => name !== '_shared' && !name.startsWith('.') && statSync(join(functionsDir, name)).isDirectory())
      .sort();
    const configuredFns = new Map();
    for (const [sectionName, entries] of sections.entries()) {
      if (!sectionName.startsWith('functions.')) continue;
      const fnName = sectionName.slice('functions.'.length);
      configuredFns.set(fnName, entries.find(entry => entry.key === 'verify_jwt') ?? null);
    }
    for (const fnName of actualFns) {
      const verifyJwt = configuredFns.get(fnName);
      if (!verifyJwt || !['true', 'false'].includes(verifyJwt.value)) {
        failures.push(
          `supabase/config.toml: Edge Function '${fnName}' must declare [functions.${fnName}] with explicit verify_jwt = true|false.`,
        );
      }
    }
    for (const fnName of configuredFns.keys()) {
      if (!actualFns.includes(fnName)) {
        failures.push(
          `supabase/config.toml: [functions.${fnName}] does not match any directory in supabase/functions/.`,
        );
      }
    }
  }

  return { failures };
}

export function checkDatabaseTypesSync(root) {
  const failures = [];
  const mobilePath = 'apps/mobile/src/types/database.types.ts';
  const edgePath = 'supabase/functions/_shared/database.types.ts';
  const mobileFull = join(root, mobilePath);
  const edgeFull = join(root, edgePath);
  const hasMobile = existsSync(mobileFull);
  const hasEdge = existsSync(edgeFull);
  if (!hasMobile && !hasEdge) return { failures };
  if (!hasMobile) {
    failures.push(`${mobilePath}: missing generated Supabase Database types copy.`);
    return { failures };
  }
  if (!hasEdge) {
    failures.push(`${edgePath}: missing generated Supabase Database types copy.`);
    return { failures };
  }
  const mobileText = readFileSync(mobileFull, 'utf8').replace(/\r\n/g, '\n');
  const edgeText = readFileSync(edgeFull, 'utf8').replace(/\r\n/g, '\n');
  if (mobileText !== edgeText) {
    failures.push(`${mobilePath} and ${edgePath} diverged; regenerate with supabase/scripts/gen-database-types.mjs.`);
  }
  return { failures };
}

export function checkSupabaseContracts(root) {
  const auth = checkAuthConfigSync(root);
  const rpc = checkRpcContracts(root);
  const dbTypes = checkDatabaseTypesSync(root);
  return {
    failures: [...auth.failures, ...rpc.failures, ...dbTypes.failures],
    checkedCalls: rpc.checkedCalls,
    sqlFunctions: rpc.sqlFunctions,
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const { failures, checkedCalls, sqlFunctions } = checkSupabaseContracts(root);
  for (const failure of failures) console.error(failure);
  if (failures.length) process.exit(1);
  console.log(
    `check-supabase-contracts: auth config in sync, ${checkedCalls} RPC call(s) verified against ${sqlFunctions} SQL function(s)`,
  );
}
