-- pgTAP: run via `supabase test db --local supabase/tests/meet_setter_account_delete.test.sql`

begin;

create extension if not exists pgtap with schema extensions;
set local search_path = extensions, public, auth;
select plan(6);

insert into auth.users (id, email, is_anonymous) values
  ('b1111111-1111-4111-8111-111111111111', 'meet-setter@example.test', true),
  ('b2222222-2222-4222-8222-222222222222', 'meet-stay@example.test', true);

insert into public.groups (id, name, invite_code, created_by) values
  ('b6aaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Meet trip', 'MSD001', 'b1111111-1111-4111-8111-111111111111');

insert into public.memberships (group_id, user_id, role) values
  ('b6aaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'b1111111-1111-4111-8111-111111111111', 'leader'),
  ('b6aaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'b2222222-2222-4222-8222-222222222222', 'follower');

insert into public.itinerary_items (
  id, group_id, title, latitude, longitude, position, created_by, meet_set_by, meet_at
) values (
  'b7bbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  'b6aaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  'Timed stop', 25.0478, 121.517, 0,
  'b1111111-1111-4111-8111-111111111111',
  'b1111111-1111-4111-8111-111111111111',
  now() + interval '1 day'
);

create temporary table meet_before on commit drop as
  select meet_schedule_revision, meet_schedule_occurrence_id
  from public.itinerary_items where id = 'b7bbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
grant select on meet_before to authenticated;

set local role authenticated;
select set_config('request.jwt.claim.sub', 'b1111111-1111-4111-8111-111111111111', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config(
  'request.jwt.claims',
  '{"sub":"b1111111-1111-4111-8111-111111111111","role":"authenticated","is_anonymous":true}',
  true
);

select lives_ok(
  $$select public.delete_anonymous_account()$$,
  'member who timed a stop can delete self while others remain'
);

reset role;

select is(
  (select count(*)::int from auth.users where id = 'b1111111-1111-4111-8111-111111111111'),
  0,
  'meet setter auth.users row is gone'
);

select is(
  (select meet_set_by from public.itinerary_items where id = 'b7bbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'),
  null,
  'meet_set_by is cleared instead of restamped'
);

select is(
  (select meet_schedule_revision from public.itinerary_items where id = 'b7bbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'),
  (select meet_schedule_revision from meet_before),
  'clearing the setter keeps the schedule revision'
);

select is(
  (select meet_schedule_occurrence_id from public.itinerary_items where id = 'b7bbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'),
  (select meet_schedule_occurrence_id from meet_before),
  'clearing the setter keeps the scheduled occurrence, so no repeat push'
);

select ok(
  exists(select 1 from public.memberships
    where group_id = 'b6aaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
      and user_id = 'b2222222-2222-4222-8222-222222222222'),
  'remaining member keeps the group'
);

select * from finish();
rollback;
