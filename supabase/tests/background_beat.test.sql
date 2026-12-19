begin;
create extension if not exists pgtap with schema extensions;
set local search_path = extensions, public, auth;
select plan(5);
insert into auth.users(id, email, is_anonymous) values
 ('b1000000-0000-4000-8000-000000000001', 'beat-leader@example.test', false),
 ('b1000000-0000-4000-8000-000000000002', 'beat-member@example.test', false);
insert into public.profiles(id, nickname) values
 ('b1000000-0000-4000-8000-000000000001', 'Leader'), ('b1000000-0000-4000-8000-000000000002', 'Member');
insert into public.groups(id, name, invite_code, created_by) values
 ('b1000000-0000-4000-8000-000000000100', 'Beat', 'BEAT100', 'b1000000-0000-4000-8000-000000000001');
insert into public.memberships(group_id, user_id, role) values
 ('b1000000-0000-4000-8000-000000000100', 'b1000000-0000-4000-8000-000000000001', 'leader'),
 ('b1000000-0000-4000-8000-000000000100', 'b1000000-0000-4000-8000-000000000002', 'follower');
insert into public.itinerary_items(id, group_id, title, latitude, longitude, position, day, kind) values
 ('b1000000-0000-4000-8000-000000000101', 'b1000000-0000-4000-8000-000000000100', 'Stop', 25, 121, 0, 1, 'stop');

select ok((select not p.prosecdef and p.proconfig = array['search_path=""']
  from pg_proc p where p.oid = 'public.background_beat(uuid,uuid,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb)'::regprocedure),
  'background_beat runs as the caller with an empty search_path');
select ok(not has_function_privilege('anon', 'public.background_beat(uuid,uuid,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb)', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.background_beat(uuid,uuid,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb)', 'EXECUTE'),
  'only signed-in callers can beat');
select ok(exists(select 1 from pg_trigger where tgname = 'trg_subgroup_invite_insert_notify'
  and tgrelid = 'public.subgroup_invites'::regclass), 'new invites push the invitee');
select ok(exists(select 1 from pg_trigger where tgname = 'trg_navigation_correction_notify'
  and tgrelid = 'public.navigation_session_history'::regclass), 'corrections wake the scope');

set local role authenticated;
select lives_ok($test$
do $assertions$
declare
 g uuid := 'b1000000-0000-4000-8000-000000000100';
 leader uuid := 'b1000000-0000-4000-8000-000000000001';
 member uuid := 'b1000000-0000-4000-8000-000000000002';
 d uuid := 'b1000000-0000-4000-8000-000000000101';
 r uuid := gen_random_uuid(); e uuid := gen_random_uuid();
 result jsonb; session_id uuid;
begin
 perform set_config('request.jwt.claim.sub', leader::text, true);
 result := public.background_beat(g, leader, jsonb_build_array(jsonb_build_object('operation_id', gen_random_uuid(),
   'entity_type', 'active_gathering', 'entity_id', g, 'entity_version', 0, 'operation_type', 'start_gathering',
   'sequence', 1, 'created_at', now(), 'payload', jsonb_build_object('activeDestinationId', d, 'navigationRequestId', r))));
 assert result#>>'{coreResults,0,status}' = 'accepted', result::text;
 assert not result ? 'snapshot', 'beat returned a recovery snapshot';

 perform set_config('request.jwt.claim.sub', member::text, true);
 perform set_config('request.jwt.claims', jsonb_build_object('sub', member, 'session_id', gen_random_uuid())::text, true);
 insert into public.live_activity_sessions(user_id, device_id, group_id, destination_id, activity_id,
   initial_distance_m, current_distance_m, travel_mode)
 values (member, 'beat-device', g, d, 'beat-activity', 5000, 5000, 'walk');
 result := public.background_beat(g, member, '[]', jsonb_build_array(jsonb_build_object('id', e, 'actorId', member, 'groupId', g,
   'navigationSessionId', null, 'capturedAt', extract(epoch from clock_timestamp()) * 1000,
   'coords', jsonb_build_object('latitude', 25, 'longitude', 121, 'accuracy', 5),
   'trackingMode', 'foreground', 'source', 'foreground', 'sequence', 1)), '{}',
   jsonb_build_object('device_id', 'beat-device', 'destination_id', d, 'current_distance_m', 4000, 'eta_seconds', 300,
     'last_progress_bucket', 4, 'updated_at', now()),
   null, jsonb_build_object('known_session_id', r));
 assert result#>'{locationResult,acceptedIds}' = jsonb_build_array(e), result::text;
 assert result->'liveActivity' = '{"updated": 1}', result::text;
 assert (select current_distance_m = 4000 and last_progress_bucket = 4 from public.live_activity_sessions
   where user_id = member), 'progress row written';
 assert result#>>'{control,hasMembership}' = 'true' and result#>>'{control,sharingEnabled}' = 'true', result::text;
 assert result#>>'{control,target,id}' = d::text, result::text;
 assert result#>>'{control,knownSession,request_id}' = r::text, result::text;
 assert result#>'{control,navigationMemberIds}' @> jsonb_build_array(leader, member), result::text;
 assert result#>>'{control,leaderId}' = leader::text, result::text;
 session_id := (result#>>'{control,session,id}')::uuid;

 result := public.background_beat(g, member, p_ack => jsonb_build_object('session_id', session_id, 'status', 'arriving',
   'detail', jsonb_build_object('distanceM', 40)));
 assert result#>>'{ack,accepted}' = 'true', result::text;
 assert (select local_status = 'arriving' from public.navigation_member_states
   where navigation_session_id = session_id and user_id = member), 'arriving ACK stored';
end;
$assertions$;
$test$, 'one beat carries core ops, GPS, the progress row, the arriving ACK and the control read');

select * from finish();
rollback;
