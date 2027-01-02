-- Bootstrap required roles, schemas, and extensions for raw supabase/postgres CI service containers.
-- Mirrors supabase/config.toml (auto_expose_new_tables = false) without Supabase CLI overhead.
create extension if not exists pgtap with schema extensions;
create extension if not exists pgcrypto with schema extensions;

-- Ensure core Supabase roles exist when running against a plain or customized postgres image.
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    create role anon nologin noinherit;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    create role authenticated nologin noinherit;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then
    create role service_role nologin noinherit bypassrls;
  end if;
end;
$$;

-- Match auto_expose_new_tables = false in supabase/config.toml.
alter default privileges in schema public revoke all on tables from anon, authenticated, service_role;
alter default privileges in schema public revoke all on sequences from anon, authenticated, service_role;
alter default privileges in schema public revoke all on functions from anon, authenticated, service_role;
alter default privileges in schema public revoke all on functions from public;

grant usage on schema public, auth, extensions, storage to anon, authenticated, service_role;
