-- Group deletion (leave, kick, purge, account delete) relies on every child row
-- going with the group. A new non-cascading FK blocks the delete or orphans rows.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = extensions, public, auth;
select plan(2);
select cmp_ok(
  (select count(*)::integer from pg_constraint
    where contype = 'f' and confrelid = 'public.groups'::regclass),
  '>', 0,
  'public.groups has referencing foreign keys');
select is(
  (select string_agg(format('%s.%s', conrelid::regclass, conname), ', ' order by conrelid::regclass::text, conname)
    from pg_constraint
    where contype = 'f' and confrelid = 'public.groups'::regclass and confdeltype <> 'c'),
  null::text,
  'every foreign key to public.groups is ON DELETE CASCADE');
select * from finish();
rollback;
