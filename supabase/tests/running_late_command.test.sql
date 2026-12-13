begin;

create extension if not exists pgtap with schema extensions;
set local search_path = extensions, public, auth;
select plan(4);

create table public.test_late_pushes(payload jsonb not null);
create or replace function extensions.notify_push(payload jsonb)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.test_late_pushes(payload) values (payload);
$$;

insert into auth.users(id, email) values
  ('e1111111-1111-4111-8111-111111111111', 'late-leader@example.test'),
  ('e2222222-2222-4222-8222-222222222222', 'late-member@example.test');
insert into public.groups(id, name, invite_code, created_by) values
  ('eaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Running late', 'LATE01',
   'e1111111-1111-4111-8111-111111111111');
insert into public.memberships(group_id, user_id, role) values
  ('eaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'e1111111-1111-4111-8111-111111111111', 'leader'),
  ('eaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'e2222222-2222-4222-8222-222222222222', 'follower');

set local role authenticated;
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config('request.jwt.claim.sub', 'e2222222-2222-4222-8222-222222222222', true);

select is(
  public.apply_core_operation_v3(
    'e6000000-0000-4000-8000-000000000001',
    'eaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', auth.uid(),
    'itinerary', 'e6000000-0000-4000-8000-000000000001', 0,
    'send_command', '{"type":"running_late"}', 1
  )->>'status',
  'accepted',
  'a member can report running late through the durable command RPC'
);
reset role;

select is(
  (select category from public.core_notification_outbox
    where operation_id = 'e6000000-0000-4000-8000-000000000001'
      and target_user_id = 'e1111111-1111-4111-8111-111111111111'),
  'follower_requests',
  'running late reaches the leader as a member request'
);
select is(
  (select count(*)::integer from public.test_late_pushes
    where payload->>'type' = 'running_late'
      and payload->>'target_user_id' = 'e1111111-1111-4111-8111-111111111111'),
  1,
  'running late is pushed once to the leader'
);
select ok(
  not exists (select 1 from public.commands where id = 'e6000000-0000-4000-8000-000000000001'),
  'running late does not raise an organizer help exception'
);

select * from finish();
rollback;
