// Run: node supabase/tests/background_beat_regression.mjs <path-to-pglite/dist/index.js>
// Test runtime: @electric-sql/pglite@0.5.8 (install in a temporary directory).
// Isolated PostgreSQL fixture: sync_group and ack_navigation_session are stubs with the
// production signatures; RLS mirrors the production policies for the rows the beat touches.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const { PGlite } = await import(pathToFileURL(resolve(process.argv[2])).href);
const db = new PGlite();
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [G, LEADER, PEER, SOLO, OUTSIDER, D, S, OLD_S, SUB, D2, S2] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map(id);
await db.exec(`
create role anon; create role authenticated; create role service_role;
create schema auth; create schema extensions;
create function auth.uid() returns uuid language sql stable as
  $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
create table memberships(group_id uuid, user_id uuid, role text, subgroup_id uuid, solo boolean not null default false, primary key(group_id,user_id));
create function extensions.is_member(g uuid) returns boolean language sql stable security definer as
  $$ select exists(select 1 from public.memberships where group_id=g and user_id=auth.uid()) $$;
create table member_privacy_settings(user_id uuid primary key, sharing_enabled boolean);
create table subgroups(id uuid primary key, group_id uuid, name text, leader_id uuid);
create table itinerary_items(id uuid primary key, group_id uuid, title text, latitude float8, longitude float8, position int, day int, subgroup_id uuid, closed_at timestamptz);
create table navigation_sessions(id uuid primary key, group_id uuid, scope_subgroup_id uuid, destination_id uuid, request_id uuid, status text,
  started_at timestamptz default now(), expires_at timestamptz default now() + interval '1 hour', version int default 1);
create table navigation_member_states(navigation_session_id uuid, user_id uuid, local_status text default 'pending', primary key(navigation_session_id,user_id));
create table destination_arrivals(group_id uuid, destination_id uuid, user_id uuid, navigation_session_id uuid);
create table navigation_session_history(group_id uuid, navigation_session_id uuid, destination_id uuid, user_id uuid, arrived boolean default false,
  arrived_at timestamptz, recorded_at timestamptz default now(), corrected_at timestamptz, corrected_by uuid, primary key(navigation_session_id,user_id));
create table live_activity_sessions(id uuid primary key default gen_random_uuid(), user_id uuid, device_id text, group_id uuid, destination_id uuid,
  current_distance_m double precision not null check (current_distance_m >= 0), eta_seconds integer, last_progress_bucket integer not null default 0
  check (last_progress_bucket between 0 and 20), accent_hex text check (accent_hex is null or accent_hex ~ '^#[0-9A-Fa-f]{6}$'), updated_at timestamptz);
create table subgroup_invites(id uuid primary key default gen_random_uuid(), group_id uuid, subgroup_id uuid, inviter_id uuid, invitee_id uuid,
  status text default 'pending');
create unique index invites_pending on subgroup_invites(subgroup_id, invitee_id) where status = 'pending';
create table push_events(payload jsonb);
create table sync_calls(args jsonb);
create function extensions.notify_push(payload jsonb) returns void language sql security definer as $$ insert into public.push_events values(payload) $$;
create function public.sync_group(p_group_id uuid, p_actor_id uuid, p_core_operations jsonb default '[]', p_location_events jsonb default '[]', p_refresh jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if not extensions.is_member(p_group_id) then raise exception 'not_member' using errcode='42501'; end if;
  insert into public.sync_calls values(jsonb_build_object('core',p_core_operations,'events',p_location_events,'refresh',p_refresh));
  return jsonb_build_object('coreResults','[]'::jsonb,'locationResult',jsonb_build_object('acceptedIds',
    (select coalesce(jsonb_agg(e->'id'),'[]') from jsonb_array_elements(p_location_events) e),'rejected','[]'::jsonb),
    'locationReceipts','[]'::jsonb,'snapshot',null,'refreshRequest',null,'refreshAcknowledgements','[]'::jsonb,
    'pendingRefreshes','[]'::jsonb,'acknowledgedIds','[]'::jsonb);
end $$;
create function public.ack_navigation_session(p_session_id uuid, p_status text, p_detail jsonb default '{}')
returns navigation_member_states language plpgsql security definer set search_path = '' as $$
declare v public.navigation_member_states;
begin
  update public.navigation_member_states n set local_status = p_status
  where n.navigation_session_id = p_session_id and n.user_id = auth.uid()
    and exists(select 1 from public.navigation_sessions s where s.id = p_session_id and s.status = 'active')
  returning * into v;
  if not found then raise exception 'navigation session not found' using errcode='P0002'; end if;
  return v;
end $$;
grant usage on schema extensions, auth to authenticated, anon, service_role;
grant select on all tables in schema public to authenticated;
grant update on live_activity_sessions to authenticated, service_role;
grant select on live_activity_sessions to service_role;
grant execute on function public.sync_group(uuid,uuid,jsonb,jsonb,jsonb), public.ack_navigation_session(uuid,text,jsonb) to authenticated;
alter table live_activity_sessions enable row level security;
create policy own on live_activity_sessions for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid() and extensions.is_member(group_id));
create policy service on live_activity_sessions for all to service_role using (true);
alter table navigation_sessions enable row level security;
create policy members on navigation_sessions for select to authenticated using (extensions.is_member(group_id));
alter table member_privacy_settings enable row level security;
create policy own on member_privacy_settings for select to authenticated using (user_id = auth.uid());
`);
await db.exec(readFileSync(new URL('../migrations/20260713190000_production_push_live_activity.sql', import.meta.url), 'utf8')
  .match(/create or replace function public\.on_live_activity_progress\(\)[\s\S]*?execute function public\.on_live_activity_progress\(\);/)[0]);
await db.exec(readFileSync(new URL('../migrations/20261219000000_background_beat.sql', import.meta.url), 'utf8'));
await db.query(`insert into memberships values ($1,$2,'leader',null,false),($1,$3,'follower',null,false),($1,$4,'follower',null,true)`, [G, LEADER, PEER, SOLO]);
await db.query(`insert into subgroups values ($1,$2,'Scouts',$3)`, [SUB, G, PEER]);
await db.query(`insert into itinerary_items values ($1,$2,'Stop',25,121,0,1,null,null),($3,$2,'Closed',25,121,1,1,null,now())`, [D, G, D2]);
await db.query(`insert into navigation_sessions(id,group_id,destination_id,request_id,status,started_at) values
  ($1,$2,$3,$4,'active',now()),($5,$2,$3,$6,'completed',now() - interval '2 hours')`, [S, G, D, id(70), OLD_S, id(80)]);
await db.query(`insert into navigation_member_states(navigation_session_id,user_id) values ($1,$2),($1,$3)`, [S, LEADER, PEER]);
await db.query(`insert into destination_arrivals values ($1,$2,$3,$4)`, [G, D, LEADER, S]);
await db.query(`insert into live_activity_sessions(user_id,device_id,group_id,destination_id,current_distance_m,last_progress_bucket)
  values ($1,'device-peer',$2,$3,5000,2),($4,'device-leader',$2,$3,5000,2)`, [PEER, G, D, LEADER]);

const as = async (user, sql, params = []) => {
  await db.exec('reset role');
  await db.query("select set_config('test.uid', $1, false)", [user ?? '']);
  await db.exec('set role authenticated');
  try { return (await db.query(sql, params)).rows; } finally { await db.exec('reset role'); }
};
const beat = (user, args) => as(user, `select public.background_beat($1,$2,$3,$4,$5,$6,$7,$8) as value`,
  [G, args.actor ?? user, JSON.stringify(args.core ?? []), JSON.stringify(args.events ?? []), JSON.stringify(args.refresh ?? {}),
    args.live === undefined ? null : JSON.stringify(args.live), args.ack === undefined ? null : JSON.stringify(args.ack),
    args.control === undefined ? null : JSON.stringify(args.control)]).then(rows => rows[0].value);
const scalar = async sql => (await db.query(sql)).rows[0].value;
const pushes = async () => (await db.query('select payload from push_events')).rows.map(row => row.payload);

await assert.rejects(beat(PEER, { actor: LEADER }), error => error.code === '28000', 'beat rejects another actor');
await assert.rejects(beat(OUTSIDER, {}), error => error.code === '42501', 'beat requires membership through sync_group');
await assert.rejects(beat(PEER, { control: [] }), error => error.code === '22023', 'beat rejects a non-object control');
await assert.rejects(beat(PEER, { events: [{ pad: 'x'.repeat(262_144) }] }), error => error.code === '22023', 'beat keeps the 256 KiB cap');

const event = { id: id(90), groupId: G, actorId: PEER };
let reply = await beat(PEER, { events: [event], refresh: { acknowledgements: [] },
  live: { device_id: 'device-peer', destination_id: D, current_distance_m: 4200, eta_seconds: 600, last_progress_bucket: 6,
    accent_hex: '#112233', updated_at: '2026-12-19T00:00:00Z' } });
assert.deepEqual(reply.locationResult.acceptedIds, [id(90)], 'beat returns the sync_group receipts');
assert.equal(Object.hasOwn(reply, 'snapshot'), false, 'beat never returns a recovery snapshot');
assert.equal(await scalar(`select (args->'refresh'->>'includeSnapshot') as value from sync_calls`), 'false', 'beat asks sync_group for receipts only');
assert.deepEqual(reply.liveActivity, { updated: 1 }, 'beat writes the caller progress row');
assert.equal(reply.control, null, 'control is read only when asked');
assert.equal(await scalar(`select current_distance_m::int || ':' || last_progress_bucket || ':' || accent_hex as value from live_activity_sessions where user_id='${PEER}'`),
  '4200:6:#112233');
assert.deepEqual(await pushes(), [], 'the owner writing its own progress row does not push its own Activity');

reply = await beat(PEER, { live: { device_id: 'device-leader', destination_id: D, current_distance_m: 1, last_progress_bucket: 19, updated_at: '2026-12-19T00:00:00Z' } });
assert.deepEqual(reply.liveActivity, { updated: 0 }, 'another device row is not writable');
reply = await beat(PEER, { live: { device_id: 'device-peer', destination_id: D, current_distance_m: 10, last_progress_bucket: 99, updated_at: '2026-12-19T00:00:00Z' } });
assert.equal(reply.liveActivity.code, '23514', 'an invalid progress row is reported');
assert.deepEqual(reply.locationResult.rejected, [], 'an invalid progress row keeps the exchange');

await db.exec('reset role');
await db.query("select set_config('test.uid', '', false)");
await db.exec('set role service_role');
await db.query(`update live_activity_sessions set current_distance_m = 0, last_progress_bucket = 0 where user_id = $1`, [PEER]);
await db.exec('reset role');
assert.equal((await pushes()).filter(push => push.category === 'live_activity').length, 1, 'a server-side progress write still pushes the owner');

reply = await beat(PEER, { ack: { session_id: OLD_S, status: 'arriving', detail: { distanceM: 40 } } });
assert.deepEqual(reply.ack, { sessionId: OLD_S, accepted: false, code: 'P0002' }, 'an ACK for an ended session is reported without failing the beat');
reply = await beat(PEER, { ack: { session_id: S, status: 'arrived' } });
assert.equal(reply.ack.accepted, false, 'only the arriving ACK rides the beat');
reply = await beat(PEER, { ack: { session_id: S, status: 'arriving' } });
assert.deepEqual(reply.ack, { sessionId: S, accepted: true });
assert.equal(await scalar(`select local_status as value from navigation_member_states where user_id='${PEER}'`), 'arriving');

await db.query(`insert into navigation_session_history(group_id,navigation_session_id,destination_id,user_id,arrived,corrected_at,corrected_by)
  values ($1,$2,$3,$4,true,'2026-12-19T01:00:00Z',$5)`, [G, OLD_S, D, PEER, LEADER]);
reply = await beat(PEER, { control: { known_session_id: id(80) } });
const control = reply.control;
assert.equal(control.actorId, PEER);
assert.equal(control.hasMembership, true);
assert.equal(control.sharingEnabled, true);
assert.equal(control.session.id, S, 'membership-default scope reads the active main session');
assert.deepEqual(control.session.navigation_member_states.map(row => row.user_id).sort(), [LEADER, PEER].sort());
assert.deepEqual(control.target, { id: D, title: 'Stop', latitude: 25, longitude: 121, position: 0, day: 1, subgroup_id: null });
assert.deepEqual(control.navigationMemberIds, [LEADER, PEER].sort(), 'solo members and non-session members are excluded');
assert.deepEqual(control.arrivedMemberIds, [LEADER]);
assert.equal(control.leaderId, LEADER);
assert.deepEqual(control.arrivalCorrections.map(row => [row.navigation_session_id, row.user_id, row.arrived, row.corrected_by]),
  [[OLD_S, PEER, true, LEADER]]);
assert.equal(control.knownSession.id, OLD_S, 'a known local Start id resolves by request_id including terminal sessions');
assert.equal(control.knownSession.status, 'completed');

const [SCOUT, D3] = [id(12), id(13)];
await db.query(`insert into memberships values ($1,$2,'follower',$3,false)`, [G, SCOUT, SUB]);
await db.query(`insert into itinerary_items values ($1,$2,'Scout stop',25,121,2,1,$3,null)`, [D3, G, SUB]);
await db.query(`insert into navigation_sessions(id,group_id,scope_subgroup_id,destination_id,request_id,status) values ($1,$2,$3,$4,$5,'active')`, [S2, G, SUB, D3, id(71)]);
await db.query(`insert into navigation_member_states(navigation_session_id,user_id) values ($1,$2)`, [S2, SCOUT]);
reply = await beat(SCOUT, { control: {} });
assert.deepEqual([reply.control.session.id, reply.control.target.id, reply.control.leaderId, reply.control.navigationMemberIds],
  [S2, D3, PEER, [SCOUT]], 'an absent scope uses the membership subgroup and its leader');
reply = await beat(SCOUT, { control: { scope_subgroup_id: null } });
assert.deepEqual([reply.control.session.id, reply.control.target], [S, null], 'an explicit null scope reads the main session without a foreign target');
reply = await beat(PEER, { control: { scope_subgroup_id: SUB } });
assert.deepEqual([reply.control.session.id, reply.control.target], [S2, null], 'an explicit scope reads only that scope');
assert.equal(reply.control.knownSession, null);
reply = await beat(SOLO, { control: {} });
assert.deepEqual([reply.control.hasMembership, reply.control.session], [true, null], 'solo members get no session');
await db.query(`insert into member_privacy_settings values ($1,false)`, [PEER]);
reply = await beat(PEER, { control: {} });
assert.deepEqual([reply.control.sharingEnabled, reply.control.session], [false, null], 'sharing off returns no session');
await db.query(`delete from member_privacy_settings`);
await db.query(`update navigation_sessions set destination_id = $1 where id = $2`, [D2, S]);
reply = await beat(PEER, { control: {} });
assert.equal(reply.control.session.id, S);
assert.deepEqual([reply.control.target, reply.control.navigationMemberIds], [null, undefined], 'a closed target returns the session only');
await db.query(`update navigation_sessions set destination_id = $1 where id = $2`, [D, S]);

await db.query('delete from push_events');
await db.query(`insert into subgroup_invites(group_id,subgroup_id,inviter_id,invitee_id) values ($1,$2,$3,$4)`, [G, SUB, PEER, LEADER]);
await db.query(`insert into subgroup_invites(group_id,subgroup_id,inviter_id,invitee_id) values ($1,$2,$3,$4)
  on conflict (subgroup_id, invitee_id) where status = 'pending' do update set inviter_id = excluded.inviter_id`, [G, SUB, PEER, LEADER]);
let sent = await pushes();
assert.equal(sent.length, 1, 'a repeated pending invite does not push again');
assert.deepEqual({ ...sent[0], entity_id: undefined }, { category: 'subgroup_invite', group_id: G, sender_id: PEER, target_user_id: LEADER,
  entity_id: undefined, title: 'Scouts' });

await db.query('delete from push_events');
await db.query(`insert into navigation_session_history(group_id,navigation_session_id,destination_id,user_id,arrived) values ($1,$2,$3,$4,true)`, [G, S, D, LEADER]);
await db.query(`update navigation_session_history set arrived = false where navigation_session_id = $1 and user_id = $2`, [S, LEADER]);
assert.deepEqual(await pushes(), [], 'uncorrected history rows do not push');
await db.query(`update navigation_session_history set corrected_at = now(), corrected_by = $3 where navigation_session_id = $1 and user_id = $2`, [S, LEADER, PEER]);
await db.query(`update navigation_session_history set arrived = true where navigation_session_id = $1 and user_id = $2`, [S, LEADER]);
sent = await pushes();
assert.deepEqual(sent, [{ category: 'arrival_correction', group_id: G, sender_id: PEER, session_id: S, member_id: LEADER, destination_id: D }],
  'one control push per correction');

assert.equal(await scalar(`select has_function_privilege('anon','public.background_beat(uuid,uuid,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb)','EXECUTE') as value`), false);
assert.equal(await scalar(`select has_function_privilege('authenticated','public.background_beat(uuid,uuid,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb)','EXECUTE') as value`), true);
for (const fn of ['on_subgroup_invite_insert_notify()', 'on_navigation_correction_notify()', 'on_live_activity_progress()']) {
  assert.equal(await scalar(`select has_function_privilege('authenticated','public.${fn}','EXECUTE') as value`), false, `${fn} is trigger-only`);
}
console.log('PASS: actor/membership/envelope fences, receipts-only exchange, own progress row without self push, isolated ACK and row failures, control read parity, invite and correction pushes, grants');
