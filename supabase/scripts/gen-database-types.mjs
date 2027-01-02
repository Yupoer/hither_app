#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, '../..');
const migrationsDir = resolve(repoRoot, 'supabase/migrations');

export const TARGET_PATHS = [
  'apps/mobile/src/types/database.types.ts',
  'supabase/functions/_shared/database.types.ts',
];

const HEADER = `// Auto-generated from supabase/migrations/ by supabase/scripts/gen-database-types.mjs.
// Regenerate via: node supabase/scripts/gen-database-types.mjs --pglite <pglite-dist-index.js>
// Do not edit by hand; CI enforces drift against migrations and \`supabase gen types\`.

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];
`;

const FOOTER = `
type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>;
type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, 'public'>];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema['Tables'] & DefaultSchema['Views'])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Views'])
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Views'])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema['Tables'] & DefaultSchema['Views'])
    ? (DefaultSchema['Tables'] & DefaultSchema['Views'])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema['Tables']
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables']
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema['Tables']
    ? DefaultSchema['Tables'][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema['Tables']
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables']
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema['Tables']
    ? DefaultSchema['Tables'][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema['Enums']
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions['schema']]['Enums']
    : never = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions['schema']]['Enums'][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema['Enums']
    ? DefaultSchema['Enums'][DefaultSchemaEnumNameOrOptions]
    : never;
`;

function mapPgTypeToTs(udtName, enums, tableNames) {
  if (!udtName) return 'unknown';
  if (udtName.startsWith('_')) {
    const inner = mapPgTypeToTs(udtName.slice(1), enums, tableNames);
    return inner.includes(' ') || inner.includes('|') ? `(${inner})[]` : `${inner}[]`;
  }
  switch (udtName) {
    case 'bool':
    case 'boolean':
      return 'boolean';
    case 'int2':
    case 'int4':
    case 'int8':
    case 'float4':
    case 'float8':
    case 'numeric':
    case 'oid':
      return 'number';
    case 'text':
    case 'varchar':
    case 'bpchar':
    case 'char':
    case 'name':
    case 'uuid':
    case 'date':
    case 'time':
    case 'timetz':
    case 'timestamp':
    case 'timestamptz':
    case 'bytea':
    case 'inet':
    case 'cidr':
    case 'macaddr':
    case 'interval':
    case 'citext':
    case 'xml':
      return 'string';
    case 'json':
    case 'jsonb':
      return 'Json';
    case 'void':
      return 'undefined';
    case 'record':
      return 'Record<string, unknown>';
    default:
      if (enums.has(udtName)) return `Database['public']['Enums'][${JSON.stringify(udtName)}]`;
      if (tableNames.has(udtName)) return `Database['public']['Tables'][${JSON.stringify(udtName)}]['Row']`;
      return 'unknown';
  }
}

function quoteKey(name) {
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name) ? name : JSON.stringify(name);
}

async function introspectWithPglite(pgliteRuntimePath) {
  const runtime = resolve(pgliteRuntimePath);
  const { PGlite } = await import(pathToFileURL(runtime).href);
  const { pgcrypto } = await import(pathToFileURL(resolve(runtime, '../contrib/pgcrypto.js')).href);
  const db = new PGlite({ extensions: { pgcrypto } });
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role bypassrls;
      create schema auth; create schema extensions; create schema storage;
      create schema vault; create schema cron; create schema net;
      create extension pgcrypto with schema extensions;
      create table auth.users(id uuid primary key, email text, is_anonymous boolean default false,
        created_at timestamptz default now(), raw_user_meta_data jsonb default '{}', raw_app_meta_data jsonb default '{}');
      create function auth.uid() returns uuid language sql stable as
        $$select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid$$;
      create function auth.jwt() returns jsonb language sql stable as
        $$select coalesce(nullif(current_setting('request.jwt.claims', true), ''),'{}')::jsonb$$;
      create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
      create table storage.objects(id uuid default gen_random_uuid(), bucket_id text, name text, owner uuid, owner_id text, metadata jsonb, created_at timestamptz default now());
      alter table storage.objects enable row level security;
      create function storage.foldername(text) returns text[] language sql as $$select string_to_array($1,'/')$$;
      create table vault.decrypted_secrets(name text, decrypted_secret text);
      create table cron.job(jobid bigint, jobname text);
      create function cron.schedule(text,text,text) returns bigint language sql as $$select 1::bigint$$;
      create function cron.unschedule(bigint) returns boolean language sql as $$select true$$;
      create publication supabase_realtime;
      grant usage on schema public, auth, extensions, storage to anon, authenticated, service_role;
      alter default privileges in schema public grant all on tables to authenticated, service_role;
      alter default privileges in schema storage grant all on tables to authenticated, service_role;
      grant all on storage.objects to authenticated, service_role;
    `);
    const migrationFiles = readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort();
    for (const file of migrationFiles) {
      const raw = readFileSync(resolve(migrationsDir, file), 'utf8')
        .replace(/^\uFEFF/, '')
        .replace(/\r\n/g, '\n')
        .replace(/create extension if not exists (pg_net|pg_cron)[^;]*;/gi, '');
      await db.exec(raw);
    }

    const enumRes = await db.query(`
      select t.typname as name, array_agg(e.enumlabel order by e.enumsortorder) as labels
      from pg_type t
      join pg_enum e on e.enumtypid = t.oid
      join pg_namespace n on n.oid = t.typnamespace
      where n.nspname = 'public'
      group by t.typname
      order by t.typname
    `);
    const enums = new Map();
    for (const row of enumRes.rows) {
      enums.set(row.name, Array.isArray(row.labels) ? row.labels : []);
    }

    const relRes = await db.query(`
      select c.relname as name, c.relkind as kind
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm')
      order by c.relname
    `);
    const tableNames = new Set(relRes.rows.filter((r) => r.kind === 'r' || r.kind === 'p').map((r) => r.name));
    const viewNames = new Set(relRes.rows.filter((r) => r.kind === 'v' || r.kind === 'm').map((r) => r.name));

    const colRes = await db.query(`
      select
        c.relname as table_name,
        a.attname as column_name,
        t.typname as udt_name,
        a.attnotnull as not_null,
        (a.atthasdef or a.attidentity <> '' or a.attgenerated <> '') as has_default,
        a.attnum as attnum
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      join pg_attribute a on a.attrelid = c.oid
      join pg_type t on t.oid = a.atttypid
      where n.nspname = 'public'
        and c.relkind in ('r', 'p', 'v', 'm')
        and a.attnum > 0
        and not a.attisdropped
      order by c.relname, a.attname
    `);

    const colsByRelation = new Map();
    for (const row of colRes.rows) {
      if (!colsByRelation.has(row.table_name)) colsByRelation.set(row.table_name, []);
      colsByRelation.get(row.table_name).push(row);
    }

    const fkRes = await db.query(`
      select
        con.conname as constraint_name,
        src.relname as source_table,
        ref.relname as target_table,
        array(
          select a.attname from unnest(con.conkey) with ordinality as k(attnum, ord)
          join pg_attribute a on a.attrelid = con.conrelid and a.attnum = k.attnum
          order by k.ord
        ) as source_columns,
        array(
          select a.attname from unnest(con.confkey) with ordinality as k(attnum, ord)
          join pg_attribute a on a.attrelid = con.confrelid and a.attnum = k.attnum
          order by k.ord
        ) as target_columns,
        exists (
          select 1 from pg_constraint u
          where u.conrelid = con.conrelid
            and u.contype in ('p', 'u')
            and u.conkey = con.conkey
        ) as is_one_to_one
      from pg_constraint con
      join pg_class src on src.oid = con.conrelid
      join pg_namespace src_ns on src_ns.oid = src.relnamespace
      join pg_class ref on ref.oid = con.confrelid
      join pg_namespace ref_ns on ref_ns.oid = ref.relnamespace
      where con.contype = 'f'
        and src_ns.nspname = 'public'
        and ref_ns.nspname = 'public'
      order by src.relname, con.conname
    `);

    const fksByTable = new Map();
    for (const row of fkRes.rows) {
      if (!fksByTable.has(row.source_table)) fksByTable.set(row.source_table, []);
      fksByTable.get(row.source_table).push(row);
    }

    const fnRes = await db.query(`
      select
        p.oid,
        p.proname as name,
        p.proretset as returns_set,
        rt.typname as return_type,
        p.pronargs as nargs,
        p.pronargdefaults as ndefaults,
        p.proargnames as arg_names,
        p.proargmodes as arg_modes,
        array(
          select t.typname
          from unnest(coalesce(p.proallargtypes, p.proargtypes::oid[])) with ordinality as a(type_oid, ord)
          join pg_type t on t.oid = a.type_oid
          order by a.ord
        ) as arg_types
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
      join pg_type rt on rt.oid = p.prorettype
      where n.nspname = 'public'
        and p.prokind = 'f'
        and rt.typname <> 'trigger'
      order by p.proname, p.oid
    `);

    return { enums, tableNames, viewNames, colsByRelation, fksByTable, functions: fnRes.rows };
  } finally {
    await db.close();
  }
}

function renderDatabaseTypes(schema) {
  const { enums, tableNames, viewNames, colsByRelation, fksByTable, functions } = schema;
  const lines = [HEADER, 'export type Database = {', '  public: {', '    Tables: {'];

  for (const table of [...tableNames].sort()) {
    const cols = colsByRelation.get(table) ?? [];
    const fks = fksByTable.get(table) ?? [];
    lines.push(`      ${quoteKey(table)}: {`);
    lines.push('        Row: {');
    for (const col of cols) {
      const ts = mapPgTypeToTs(col.udt_name, enums, tableNames);
      const nullable = col.not_null ? ts : `${ts} | null`;
      lines.push(`          ${quoteKey(col.column_name)}: ${nullable};`);
    }
    lines.push('        };');
    lines.push('        Insert: {');
    for (const col of cols) {
      const ts = mapPgTypeToTs(col.udt_name, enums, tableNames);
      const optional = !col.not_null || col.has_default;
      const nullable = col.not_null ? ts : `${ts} | null`;
      lines.push(`          ${quoteKey(col.column_name)}${optional ? '?' : ''}: ${nullable};`);
    }
    lines.push('        };');
    lines.push('        Update: {');
    for (const col of cols) {
      const ts = mapPgTypeToTs(col.udt_name, enums, tableNames);
      const nullable = col.not_null ? ts : `${ts} | null`;
      lines.push(`          ${quoteKey(col.column_name)}?: ${nullable};`);
    }
    lines.push('        };');
    if (fks.length === 0) {
      lines.push('        Relationships: [];');
    } else {
      lines.push('        Relationships: [');
      for (const fk of fks) {
        lines.push('          {');
        lines.push(`            foreignKeyName: ${JSON.stringify(fk.constraint_name)};`);
        lines.push(`            columns: ${JSON.stringify(fk.source_columns)};`);
        lines.push(`            isOneToOne: ${Boolean(fk.is_one_to_one)};`);
        lines.push(`            referencedRelation: ${JSON.stringify(fk.target_table)};`);
        lines.push(`            referencedColumns: ${JSON.stringify(fk.target_columns)};`);
        lines.push('          },');
      }
      lines.push('        ];');
    }
    lines.push('      };');
  }
  lines.push('    };');

  if (viewNames.size === 0) {
    lines.push('    Views: {');
    lines.push('      [_ in never]: never;');
    lines.push('    };');
  } else {
    lines.push('    Views: {');
    for (const view of [...viewNames].sort()) {
      const cols = colsByRelation.get(view) ?? [];
      lines.push(`      ${quoteKey(view)}: {`);
      lines.push('        Row: {');
      for (const col of cols) {
        const ts = mapPgTypeToTs(col.udt_name, enums, tableNames);
        lines.push(`          ${quoteKey(col.column_name)}: ${ts} | null;`);
      }
      lines.push('        };');
      lines.push('        Relationships: [];');
      lines.push('      };');
    }
    lines.push('    };');
  }

  const fnGroups = new Map();
  for (const fn of functions) {
    if (!fnGroups.has(fn.name)) fnGroups.set(fn.name, []);
    fnGroups.get(fn.name).push(fn);
  }

  lines.push('    Functions: {');
  for (const name of [...fnGroups.keys()].sort()) {
    const overloads = fnGroups.get(name);
    const renderedOverloads = overloads.map((fn) => {
      const argNames = fn.arg_names ?? [];
      const argModes = fn.arg_modes ?? [];
      const argTypes = fn.arg_types ?? [];
      const inArgs = [];
      const tableCols = [];
      let inIndex = 0;
      const totalIn = argModes.length
        ? argModes.filter((m) => m === 'i' || m === 'b' || m === 'v').length
        : argTypes.length;
      const firstDefaultIdx = totalIn - Number(fn.ndefaults ?? 0);

      for (let i = 0; i < argTypes.length; i += 1) {
        const mode = argModes[i] ?? 'i';
        const argName = argNames[i] || `arg_${i + 1}`;
        const ts = mapPgTypeToTs(argTypes[i], enums, tableNames);
        if (mode === 't' || mode === 'o') {
          tableCols.push({ name: argName, ts });
        } else {
          const isOptional = inIndex >= firstDefaultIdx;
          inArgs.push({ name: argName, ts, isOptional });
          inIndex += 1;
        }
      }

      let argsStr;
      if (inArgs.length === 0) {
        argsStr = 'Record<PropertyKey, never>';
      } else {
        const entries = inArgs.map((a) => `${quoteKey(a.name)}${a.isOptional ? '?' : ''}: ${a.ts} | null`);
        argsStr = `{ ${entries.join('; ')} }`;
      }

      let returnStr;
      if (tableCols.length > 0) {
        const rowType = `{ ${tableCols.map((c) => `${quoteKey(c.name)}: ${c.ts}`).join('; ')} }`;
        returnStr = fn.returns_set ? `${rowType}[]` : rowType;
      } else {
        const baseRet = mapPgTypeToTs(fn.return_type, enums, tableNames);
        returnStr = fn.returns_set ? (baseRet.includes('|') ? `(${baseRet})[]` : `${baseRet}[]`) : baseRet;
      }

      return `{ Args: ${argsStr}; Returns: ${returnStr} }`;
    });

    if (renderedOverloads.length === 1) {
      lines.push(`      ${quoteKey(name)}: ${renderedOverloads[0]};`);
    } else {
      lines.push(`      ${quoteKey(name)}: ${renderedOverloads.join(' | ')};`);
    }
  }
  lines.push('    };');

  if (enums.size === 0) {
    lines.push('    Enums: {');
    lines.push('      [_ in never]: never;');
    lines.push('    };');
  } else {
    lines.push('    Enums: {');
    for (const [enumName, labels] of [...enums.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      lines.push(`      ${quoteKey(enumName)}: ${labels.map((l) => JSON.stringify(l)).join(' | ')};`);
    }
    lines.push('    };');
  }

  lines.push('    CompositeTypes: {');
  lines.push('      [_ in never]: never;');
  lines.push('    };');
  lines.push('  };');
  lines.push('};');
  lines.push(FOOTER.trimEnd());
  return lines.join('\n') + '\n';
}

export function extractPublicSchemaInventory(tsSource) {
  const normalized = tsSource.replace(/\r\n/g, '\n');
  const publicMatch = /["']?public["']?:\s*\{/.exec(normalized);
  if (!publicMatch) throw new Error('Could not find public schema block in generated types');
  const section = (label) => {
    const startIdx = normalized.indexOf(`${label}: {`, publicMatch.index);
    if (startIdx < 0) return '';
    let depth = 0;
    let open = -1;
    for (let i = startIdx; i < normalized.length; i += 1) {
      if (normalized[i] === '{') {
        if (open < 0) open = i;
        depth += 1;
      } else if (normalized[i] === '}') {
        depth -= 1;
        if (depth === 0) return normalized.slice(open + 1, i);
      }
    }
    return '';
  };

  const topLevelKeys = (block) => {
    const keys = [];
    let depth = 0;
    let i = 0;
    while (i < block.length) {
      const ch = block[i];
      if (depth === 0) {
        const rest = block.slice(i);
        const m = /^(?:^|[\s,{])(?:"([^"]+)"|'([^']+)'|([A-Za-z_][A-Za-z0-9_]*))\s*\??\s*:/.exec(rest);
        if (m && (i === 0 || /[\s,{]/.test(block[i - 1]) || /[\s,{]/.test(rest[0]))) {
          keys.push(m[1] ?? m[2] ?? m[3]);
          i += m[0].length;
          continue;
        }
      }
      if (ch === '{' || ch === '[') depth += 1;
      else if (ch === '}' || ch === ']') depth = Math.max(0, depth - 1);
      i += 1;
    }
    return [...new Set(keys)].sort();
  };

  const tablesBlock = section('Tables');
  const viewsBlock = section('Views');
  const functionsBlock = section('Functions');
  const enumsBlock = section('Enums');

  const tableColumns = {};
  for (const table of topLevelKeys(tablesBlock)) {
    const esc = table.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`(?:^|[\\s,{])(?:"${esc}"|'${esc}'|${esc})\\s*:\\s*\\{[\\s\\S]*?Row:\\s*\\{`);
    const match = re.exec(tablesBlock);
    if (!match) {
      tableColumns[table] = [];
      continue;
    }
    let depth = 1;
    let end = match.index + match[0].length;
    while (end < tablesBlock.length && depth > 0) {
      if (tablesBlock[end] === '{') depth += 1;
      else if (tablesBlock[end] === '}') depth -= 1;
      end += 1;
    }
    tableColumns[table] = topLevelKeys(tablesBlock.slice(match.index + match[0].length, end - 1));
  }

  return {
    tables: topLevelKeys(tablesBlock),
    tableColumns,
    views: topLevelKeys(viewsBlock),
    functions: topLevelKeys(functionsBlock),
    enums: topLevelKeys(enumsBlock),
  };
}

export function compareSchemaInventories(checkedInSource, supabaseGenSource) {
  const checked = extractPublicSchemaInventory(checkedInSource);
  const generated = extractPublicSchemaInventory(supabaseGenSource);
  const diffs = [];

  for (const key of ['tables', 'views', 'enums']) {
    const onlyChecked = checked[key].filter((x) => !generated[key].includes(x));
    const onlyGen = generated[key].filter((x) => !checked[key].includes(x));
    if (onlyChecked.length) diffs.push(`${key} only in checked-in types: ${onlyChecked.join(', ')}`);
    if (onlyGen.length) diffs.push(`${key} missing from checked-in types: ${onlyGen.join(', ')}`);
  }

  for (const table of generated.tables) {
    const checkedCols = checked.tableColumns[table] ?? [];
    const genCols = generated.tableColumns[table] ?? [];
    const missing = genCols.filter((c) => !checkedCols.includes(c));
    const extra = checkedCols.filter((c) => !genCols.includes(c));
    if (missing.length) diffs.push(`table ${table} missing columns: ${missing.join(', ')}`);
    if (extra.length) diffs.push(`table ${table} extra columns: ${extra.join(', ')}`);
  }

  const missingFns = generated.functions.filter((f) => !checked.functions.includes(f));
  if (missingFns.length) diffs.push(`functions missing from checked-in types: ${missingFns.join(', ')}`);

  return diffs;
}

async function main() {
  const args = process.argv.slice(2);
  const check = args.includes('--check');
  const fromSupabase = args.includes('--from-supabase');
  const pgliteIdx = args.indexOf('--pglite');
  const pglitePath = pgliteIdx >= 0 ? args[pgliteIdx + 1] : null;
  const driftIdx = args.indexOf('--check-supabase-drift');
  const driftPath = driftIdx >= 0 ? args[driftIdx + 1] : null;

  if (driftPath) {
    const primary = readFileSync(resolve(repoRoot, TARGET_PATHS[0]), 'utf8');
    const secondary = readFileSync(resolve(repoRoot, TARGET_PATHS[1]), 'utf8');
    if (primary.replace(/\r\n/g, '\n') !== secondary.replace(/\r\n/g, '\n')) {
      console.error(`Database type copies diverged between ${TARGET_PATHS[0]} and ${TARGET_PATHS[1]}`);
      process.exit(1);
    }
    const supa = readFileSync(resolve(driftPath), 'utf8');
    const diffs = compareSchemaInventories(primary, supa);
    if (diffs.length) {
      console.error('Database types drifted from `supabase gen types typescript --local --schema public`:');
      for (const diff of diffs) console.error(`  - ${diff}`);
      process.exit(1);
    }
    const inv = extractPublicSchemaInventory(primary);
    console.log(`check-supabase-drift: OK (${inv.tables.length} tables, ${inv.views.length} views, ${inv.functions.length} functions)`);
    return;
  }

  let output;
  if (fromSupabase) {
    output = execFileSync('supabase', ['gen', 'types', 'typescript', '--local', '--schema', 'public'], {
      cwd: repoRoot,
      encoding: 'utf8',
    });
  } else if (pglitePath) {
    const schema = await introspectWithPglite(pglitePath);
    output = renderDatabaseTypes(schema);
  } else {
    throw new Error('Usage: gen-database-types.mjs (--pglite <path> | --from-supabase) [--check] | --check-supabase-drift <file>');
  }

  if (check) {
    const normalizedExpected = output.replace(/\r\n/g, '\n');
    let failed = false;
    for (const rel of TARGET_PATHS) {
      const full = resolve(repoRoot, rel);
      const actual = readFileSync(full, 'utf8').replace(/\r\n/g, '\n');
      if (actual !== normalizedExpected) {
        console.error(`Database types drift detected in ${rel}. Run: node supabase/scripts/gen-database-types.mjs --pglite <pglite>`);
        failed = true;
      }
    }
    if (failed) process.exit(1);
    console.log(`gen-database-types: ${TARGET_PATHS.join(' and ')} are up to date.`);
    return;
  }

  for (const rel of TARGET_PATHS) {
    writeFileSync(resolve(repoRoot, rel), output, 'utf8');
  }
  const inv = extractPublicSchemaInventory(output);
  console.log(`Generated ${TARGET_PATHS.join(' and ')} (${inv.tables.length} tables, ${inv.views.length} views, ${inv.functions.length} functions).`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
