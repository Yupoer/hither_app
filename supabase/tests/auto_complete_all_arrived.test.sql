begin;
create extension if not exists pgtap with schema extensions;
set local search_path = extensions, public, auth;
select plan(33);

create table public.test_auto_complete_pushes(id bigint generated always as identity, payload jsonb);
create or replace function extensions.notify_push(payload jsonb)
returns void language sql security definer as $$
  insert into public.test_auto_complete_pushes(payload) values (payload)
$$;

insert into auth.users(id, email) values
 ('11111111-1111-4111-8111-111111111111', 'complete-leader@example.test'),
 ('22222222-2222-4222-8222-222222222222', 'complete-member@example.test'),
 ('33333333-3333-4333-8333-333333333333', 'complete-sub-leader@example.test'),
 ('44444444-4444-4444-8444-444444444444', 'complete-sub-member@example.test');
insert into public.groups(id, name, invite_code, created_by) values
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Auto complete', 'AUTODN', '11111111-1111-4111-8111-111111111111');
insert into public.trip_entitlements(group_id, owner_user_id, plan_code, status, source, expires_at) values
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '11111111-1111-4111-8111-111111111111',
  'small_trip_pass', 'active', 'grant', now() + interval '1 day');
insert into public.memberships(group_id, user_id, role) values
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '11111111-1111-4111-8111-111111111111', 'leader'),
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '22222222-2222-4222-8222-222222222222', 'follower');
insert into public.subgroups(id, group_id, name, mode, leader_id) values
 ('aaaaaaaa-aaaa-4aaa-8aaa-000000000900', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Sub', 'led',
  '33333333-3333-4333-8333-333333333333');
insert into public.memberships(group_id, user_id, role, subgroup_id) values
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '33333333-3333-4333-8333-333333333333', 'follower', 'aaaaaaaa-aaaa-4aaa-8aaa-000000000900'),
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '44444444-4444-4444-8444-444444444444', 'follower', 'aaaaaaaa-aaaa-4aaa-8aaa-000000000900');
insert into public.itinerary_items(id, group_id, title, latitude, longitude, position, day, kind, subgroup_id)
select ('aaaaaaaa-aaaa-4aaa-8aaa-' || lpad(n::text, 12, '0'))::uuid, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  'Stop ' || n, 25, 121, n, 1, 'stop',
  case when n = 5 then 'aaaaaaaa-aaaa-4aaa-8aaa-000000000900'::uuid end
from generate_series(1, 7) n;

create function pg_temp.id(n integer) returns uuid language sql immutable as $$
  select ('aaaaaaaa-aaaa-4aaa-8aaa-' || lpad(n::text, 12, '0'))::uuid
$$;
create function pg_temp.call(n integer, op text, actor uuid, stop integer, extra jsonb default '{}'::jsonb)
returns text language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', actor::text, true);
  return public.apply_core_operation_v3(pg_temp.id(n), 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', actor,
    case when op = 'start_gathering' then 'active_gathering' else 'itinerary' end,
    case op when 'record_arrival' then pg_temp.id(stop)::text
      when 'set_solo' then actor::text else 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' end,
    0, op,
    case when op = 'set_solo' then jsonb_build_object('userId', actor)
    else jsonb_build_object('activeDestinationId', pg_temp.id(stop), 'destinationId', pg_temp.id(stop),
      'navigationSessionId', pg_temp.id(100 + stop), 'navigationRequestId', pg_temp.id(100 + stop),
      'occurredAt', now(), 'arrived', true, 'arrivedAt', now()) end || extra,
    n, '{}'::uuid[])->>'status';
end;
$$;
create function pg_temp.session_status(stop integer) returns text language sql security definer as $$
  select status from public.navigation_sessions where id = pg_temp.id(100 + stop)
$$;
create function pg_temp.completed_pushes(stop integer) returns bigint language sql security definer as $$
  select count(*) from public.test_auto_complete_pushes
  where payload->>'status' = 'gathering_completed' and payload->>'entity_id' = pg_temp.id(100 + stop)::text
$$;
do $$ begin
  execute format('grant usage on schema %I to authenticated',
    (select nspname from pg_namespace where oid = pg_my_temp_schema()));
end $$;
select is((select manual_completion from public.groups where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
  false, 'automatic completion is the default');
set local role authenticated;

select is(pg_temp.call(201, 'start_gathering', '11111111-1111-4111-8111-111111111111', 1), 'accepted', 'start stop 1');
select is(pg_temp.call(202, 'record_arrival', '11111111-1111-4111-8111-111111111111', 1), 'accepted', 'leader arrives');
select is(pg_temp.session_status(1), 'active', 'one missing member keeps the session active');
select is(pg_temp.call(203, 'record_arrival', '22222222-2222-4222-8222-222222222222', 1), 'accepted',
  'a follower arriving last is accepted');
select is(pg_temp.session_status(1), 'completed', 'the last arrival completes the session');
select ok((select closed_at is not null and closed_by_session_id = pg_temp.id(101)
  from public.itinerary_items where id = pg_temp.id(1)), 'the stop is closed by its own session');
select is(pg_temp.completed_pushes(1), 2::bigint, 'each participant is notified once');
reset role;
select is((select count(distinct payload->>'target_user_id') from public.test_auto_complete_pushes
  where payload->>'status' = 'gathering_completed' and payload->>'version' is not null
    and payload->>'title' = 'Stop 1'), 2::bigint, 'pushes target different participants with a lifecycle version');
set local role authenticated;
select is(pg_temp.call(203, 'record_arrival', '22222222-2222-4222-8222-222222222222', 1), 'duplicate', 'arrival replay');
select is(pg_temp.call(204, 'complete_destination', '11111111-1111-4111-8111-111111111111', 1,
  jsonb_build_object('sessionId', pg_temp.id(101), 'reason', 'all_arrived')), 'accepted',
  'a client that still completes manually gets a harmless accept');
select is(pg_temp.completed_pushes(1), 2::bigint, 'replays never notify again');

select set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', true);
select throws_ok($$select public.set_manual_completion('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true)$$,
  '42501', 'not_leader', 'a follower cannot change the switch');
select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
select lives_ok($$select public.set_manual_completion('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true)$$,
  'the leader keeps manual completion');
select is(pg_temp.call(211, 'start_gathering', '11111111-1111-4111-8111-111111111111', 2), 'accepted', 'start stop 2');
select is(pg_temp.call(212, 'record_arrival', '11111111-1111-4111-8111-111111111111', 2)
  || pg_temp.call(213, 'record_arrival', '22222222-2222-4222-8222-222222222222', 2), 'acceptedaccepted', 'everyone arrives');
select is(pg_temp.session_status(2), 'active', 'manual mode waits for the leader');
select is(pg_temp.completed_pushes(2), 0::bigint, 'manual mode sends no automatic notification');
select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
select public.set_manual_completion('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', false);
select is(pg_temp.session_status(2), 'completed', 'returning to automatic completes a fully arrived stop');
select is(pg_temp.completed_pushes(2), 2::bigint, 'and notifies its participants once');

select is(pg_temp.call(221, 'start_gathering', '11111111-1111-4111-8111-111111111111', 3), 'accepted', 'start stop 3');
select is(pg_temp.call(222, 'record_arrival', '11111111-1111-4111-8111-111111111111', 3), 'accepted', 'leader arrives at stop 3');
select is(pg_temp.call(223, 'set_solo', '22222222-2222-4222-8222-222222222222', 3, '{"solo":true}'), 'accepted',
  'the missing member goes solo');
select is(pg_temp.session_status(3), 'completed', 'a solo member no longer blocks completion');
select is(pg_temp.completed_pushes(3), 1::bigint, 'a solo member is not notified');
select is(pg_temp.call(224, 'set_solo', '22222222-2222-4222-8222-222222222222', 3, '{"solo":false}'), 'accepted', 'rejoin');

select is(pg_temp.call(231, 'start_gathering', '11111111-1111-4111-8111-111111111111', 4), 'accepted', 'start main stop 4');
select is(pg_temp.call(232, 'start_gathering', '33333333-3333-4333-8333-333333333333', 5,
  jsonb_build_object('scopeSubgroupId', pg_temp.id(900))), 'accepted', 'start subgroup stop 5');
select is(pg_temp.call(233, 'record_arrival', '33333333-3333-4333-8333-333333333333', 5, jsonb_build_object('scopeSubgroupId', pg_temp.id(900)))
  || pg_temp.call(234, 'record_arrival', '44444444-4444-4444-8444-444444444444', 5, jsonb_build_object('scopeSubgroupId', pg_temp.id(900))),
  'acceptedaccepted', 'the subgroup arrives');
select is(pg_temp.session_status(5) || ' ' || pg_temp.session_status(4), 'completed active',
  'a subgroup completes without touching the main team');

reset role;
select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
update public.groups set manual_completion = true where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
select public.record_destination_arrival('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', pg_temp.id(6), u, 'manual', u)
from unnest(array['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222']::uuid[]) u;
select ok((select closed_at is null from public.itinerary_items where id = pg_temp.id(6)),
  'the legacy arrival RPC honours manual completion');
update public.groups set manual_completion = false where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
select public.record_destination_arrival('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', pg_temp.id(7), u, 'manual', u)
from unnest(array['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222']::uuid[]) u;
select ok((select closed_at is not null from public.itinerary_items where id = pg_temp.id(7)),
  'the legacy arrival RPC still completes automatically');
select ok(not has_function_privilege('authenticated', 'hither_private.auto_complete_arrived_sessions(uuid)', 'execute'),
  'clients cannot call the evaluator directly');

select * from finish();
rollback;
