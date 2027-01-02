// Runs all single-session Supabase pgTAP SQL tests in-process via PGlite + @electric-sql/pglite-pgtap.
// Excludes tests that require PostgreSQL dblink (multi-session races); those run on real PostgreSQL.
import { readFileSync, readdirSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const runtimeRoot = resolve(process.argv[2]);
const skipDblink = process.argv.includes('--skip-dblink');
const supabaseRoot = resolve(new URL('../', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const { PGlite } = await import(pathToFileURL(join(runtimeRoot, '@electric-sql/pglite/dist/index.js')).href);
const { pgcrypto } = await import(pathToFileURL(join(runtimeRoot, '@electric-sql/pglite/dist/contrib/pgcrypto.js')).href);
const { pgtap } = await import(pathToFileURL(join(runtimeRoot, '@electric-sql/pglite-pgtap/dist/index.js')).href);

const read = p => readFileSync(p, 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
const t0 = performance.now();
const db = new PGlite({ extensions: { pgcrypto, pgtap } });

try {
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create schema extensions; create schema storage;
    create schema vault; create schema cron; create schema net;
    create extension pgcrypto with schema extensions;
    create extension pgtap with schema extensions;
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
    grant all on storage.objects to authenticated, service_role;
  `);

  const migDir = join(supabaseRoot, 'migrations');
  let applied = 0;
  for (const name of readdirSync(migDir).filter(n => n.endsWith('.sql')).sort()) {
    const sql = read(join(migDir, name)).replace(/create extension if not exists (pg_net|pg_cron)[^;]*;/gi, '');
    await db.exec(sql);
    applied++;
  }
  const tMig = performance.now();

  const testDir = join(supabaseRoot, 'tests');
  const allTests = readdirSync(testDir).filter(n => n.endsWith('.test.sql')).sort();
  let pass = 0;
  let skipped = 0;
  let assertions = 0;
  const failures = [];

  for (const name of allTests) {
    const sql = read(join(testDir, name));
    if (skipDblink && /\bdblink\b/i.test(sql)) {
      skipped++;
      continue;
    }
    try {
      await db.exec("set request.jwt.claims = '{}'; set request.jwt.claim.sub = '';");
      const results = await db.exec(sql);
      const tapLines = [];
      for (const r of results) {
        if (!r?.rows) continue;
        for (const row of r.rows) {
          for (const v of Object.values(row)) {
            if (typeof v === 'string' && /^(ok |not ok |1\.\.)/.test(v)) tapLines.push(v);
          }
        }
      }
      const bad = tapLines.filter(l => l.startsWith('not ok '));
      const ok = tapLines.filter(l => l.startsWith('ok '));
      if (bad.length) {
        failures.push(`${name}: ${bad.length} failed (${bad[0]})`);
      } else {
        pass++;
        assertions += ok.length;
      }
    } catch (err) {
      failures.push(`${name}: ${err.message.split('\n')[0]}`);
      try { await db.exec('rollback;'); } catch {}
    } finally {
      try { await db.exec('reset role; rollback;'); } catch {}
    }
  }

  const totalSec = (performance.now() - t0) / 1000;
  const migSec = (tMig - t0) / 1000;
  const testSec = (performance.now() - tMig) / 1000;
  console.log(`PGlite pgTAP: ${pass} passed, ${skipped} skipped (dblink), ${failures.length} failed, ${assertions} TAP assertions (${applied} migrations in ${migSec.toFixed(2)}s, tests in ${testSec.toFixed(2)}s, total ${totalSec.toFixed(2)}s)`);
  if (failures.length) {
    for (const f of failures) console.error(`  FAIL ${f}`);
    process.exitCode = 1;
  }
} finally {
  await db.close();
}
