begin;

-- One background upload beat: the sync_group exchange plus the caller's Live Activity
-- row, an arriving ACK and the navigation control read, in one request and transaction.
-- Security invoker: every read and the Live Activity write run under the caller's RLS,
-- and the writes that need more go through sync_group and ack_navigation_session,
-- which authenticate the same caller.
create or replace function public.background_beat(
  p_group_id uuid,
  p_actor_id uuid,
  p_core_operations jsonb default '[]',
  p_location_events jsonb default '[]',
  p_refresh jsonb default '{}',
  p_live_activity jsonb default null,
  p_ack jsonb default null,
  p_control jsonb default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_result jsonb;
  v_live jsonb;
  v_ack jsonb;
  v_control jsonb;
  v_updated integer;
  v_member public.memberships%rowtype;
  v_has_member boolean := false;
  v_sharing boolean;
  v_scope uuid;
  v_known_scope uuid;
  v_session public.navigation_sessions%rowtype;
  v_target public.itinerary_items%rowtype;
  v_scoped uuid[];
begin
  if v_actor is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if p_actor_id is distinct from v_actor then raise exception 'account_changed' using errcode = '28000'; end if;
  if (p_live_activity is not null and jsonb_typeof(p_live_activity) is distinct from 'object')
    or (p_ack is not null and jsonb_typeof(p_ack) is distinct from 'object')
    or (p_control is not null and jsonb_typeof(p_control) is distinct from 'object')
    or octet_length(jsonb_build_object('p_group_id', p_group_id, 'p_actor_id', p_actor_id,
      'p_core_operations', p_core_operations, 'p_location_events', p_location_events, 'p_refresh', p_refresh,
      'p_live_activity', p_live_activity, 'p_ack', p_ack, 'p_control', p_control)::text) > 262144 then
    raise exception 'invalid background beat envelope' using errcode = '22023';
  end if;

  v_result := public.sync_group(p_group_id, p_actor_id, p_core_operations, p_location_events,
    coalesce(p_refresh, '{}'::jsonb) || '{"includeSnapshot": false}'::jsonb) - 'snapshot';

  -- A rejected progress row or ACK must not roll back the accepted outbox rows above.
  if p_live_activity is not null then
    begin
      update public.live_activity_sessions
      set current_distance_m = (p_live_activity->>'current_distance_m')::double precision,
          eta_seconds = (p_live_activity->>'eta_seconds')::integer,
          last_progress_bucket = (p_live_activity->>'last_progress_bucket')::integer,
          accent_hex = coalesce(p_live_activity->>'accent_hex', accent_hex),
          updated_at = (p_live_activity->>'updated_at')::timestamptz
      where user_id = v_actor
        and group_id = p_group_id
        and device_id = p_live_activity->>'device_id'
        and destination_id = (p_live_activity->>'destination_id')::uuid;
      get diagnostics v_updated = row_count;
      v_live := jsonb_build_object('updated', v_updated);
    exception when others then
      v_live := jsonb_build_object('updated', 0, 'code', sqlstate);
    end;
  end if;

  if p_ack is not null then
    begin
      if p_ack->>'status' is distinct from 'arriving' then
        raise exception 'invalid background beat ack' using errcode = '22023';
      end if;
      perform public.ack_navigation_session((p_ack->>'session_id')::uuid, 'arriving',
        coalesce(p_ack->'detail', '{}'::jsonb));
      v_ack := jsonb_build_object('sessionId', p_ack->>'session_id', 'accepted', true);
    exception when others then
      v_ack := jsonb_build_object('sessionId', p_ack->>'session_id', 'accepted', false, 'code', sqlstate);
    end;
  end if;

  if p_control is not null then
    select * into v_member from public.memberships m where m.group_id = p_group_id and m.user_id = v_actor;
    v_has_member := found;
    v_sharing := coalesce((select s.sharing_enabled from public.member_privacy_settings s where s.user_id = v_actor), true);
    -- An absent scope means the membership default; an explicit null is the main team.
    v_known_scope := case when p_control ? 'scope_subgroup_id' then (p_control->>'scope_subgroup_id')::uuid end;
    v_scope := case when p_control ? 'scope_subgroup_id' then v_known_scope else v_member.subgroup_id end;
    v_control := jsonb_build_object('actorId', v_actor, 'hasMembership', v_has_member, 'sharingEnabled', v_sharing,
      'session', null, 'target', null, 'knownSession', null);

    if p_control->>'known_session_id' is not null then
      v_control := v_control || jsonb_build_object('knownSession', (
        select to_jsonb(s) || jsonb_build_object('navigation_member_states', coalesce((
          select jsonb_agg(jsonb_build_object('user_id', n.user_id))
          from public.navigation_member_states n where n.navigation_session_id = s.id), '[]'::jsonb))
        from public.navigation_sessions s
        where s.group_id = p_group_id
          and s.scope_subgroup_id is not distinct from v_known_scope
          and (s.id::text = p_control->>'known_session_id' or s.request_id::text = p_control->>'known_session_id')
        order by (s.id::text = p_control->>'known_session_id') desc
        limit 1));
    end if;

    if v_has_member and not v_member.solo and v_sharing then
      select * into v_session from public.navigation_sessions s
      where s.group_id = p_group_id and s.status = 'active'
        and s.scope_subgroup_id is not distinct from v_scope
        and s.expires_at > now()
      order by s.started_at desc
      limit 1;
      if found then
        v_control := v_control || jsonb_build_object('session', to_jsonb(v_session) || jsonb_build_object(
          'navigation_member_states', coalesce((
            select jsonb_agg(jsonb_build_object('user_id', n.user_id))
            from public.navigation_member_states n where n.navigation_session_id = v_session.id), '[]'::jsonb)));
        select * into v_target from public.itinerary_items i
        where i.group_id = p_group_id and i.id = v_session.destination_id;
        if found and v_target.day is not null and v_target.closed_at is null
          and v_target.subgroup_id is not distinct from v_member.subgroup_id then
          v_scoped := array(
            select m.user_id from public.memberships m
            where m.group_id = p_group_id and not m.solo
              and m.subgroup_id is not distinct from v_scope
              and exists (select 1 from public.navigation_member_states n
                where n.navigation_session_id = v_session.id and n.user_id = m.user_id)
            order by m.user_id);
          v_control := v_control || jsonb_build_object(
            'target', jsonb_build_object('id', v_target.id, 'title', v_target.title, 'latitude', v_target.latitude,
              'longitude', v_target.longitude, 'position', v_target.position, 'day', v_target.day,
              'subgroup_id', v_target.subgroup_id),
            'navigationMemberIds', to_jsonb(v_scoped),
            'arrivedMemberIds', coalesce((
              select jsonb_agg(a.user_id order by a.user_id) from public.destination_arrivals a
              where a.group_id = p_group_id and a.destination_id = v_session.destination_id
                and a.navigation_session_id = v_session.id), '[]'::jsonb),
            'leaderId', case when v_scope is null
              then (select m.user_id from public.memberships m
                where m.group_id = p_group_id and m.role = 'leader' and m.user_id = any(v_scoped)
                order by m.user_id limit 1)
              else (select g.leader_id from public.subgroups g where g.group_id = p_group_id and g.id = v_scope) end,
            'arrivalCorrections', coalesce((
              select jsonb_agg(jsonb_build_object('navigation_session_id', h.navigation_session_id,
                'destination_id', h.destination_id, 'user_id', h.user_id, 'arrived', h.arrived,
                'arrived_at', h.arrived_at, 'corrected_at', h.corrected_at, 'corrected_by', h.corrected_by)
                order by h.corrected_at, h.user_id)
              from public.navigation_session_history h
              where h.group_id = p_group_id and h.corrected_at is not null and h.destination_id is not null), '[]'::jsonb));
        end if;
      end if;
    end if;
  end if;

  return v_result || jsonb_build_object('liveActivity', v_live, 'ack', v_ack, 'control', v_control);
end;
$$;

revoke all on function public.background_beat(uuid, uuid, jsonb, jsonb, jsonb, jsonb, jsonb, jsonb)
  from public, anon, service_role;
grant execute on function public.background_beat(uuid, uuid, jsonb, jsonb, jsonb, jsonb, jsonb, jsonb)
  to authenticated;

-- The owner's device already updated its own Activity locally when it wrote this row.
-- Rows written by others (service role) still push to the owner.
create or replace function public.on_live_activity_progress()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.user_id = (select auth.uid()) then
    return new;
  end if;
  if new.last_progress_bucket is distinct from old.last_progress_bucket
     or abs(new.current_distance_m - old.current_distance_m) >= 50
     or abs(coalesce(new.eta_seconds, 0) - coalesce(old.eta_seconds, 0)) >= 60 then
    perform extensions.notify_push(jsonb_build_object(
      'category', 'live_activity',
      'group_id', new.group_id,
      'sender_id', new.user_id,
      'target_user_id', new.user_id,
      'destination_id', new.destination_id
    ));
  end if;
  return new;
end;
$$;
revoke execute on function public.on_live_activity_progress() from public, anon, authenticated;

-- A backgrounded invitee has no open Realtime channel; the invite reaches it by push.
create or replace function public.on_subgroup_invite_insert_notify()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'pending' then
    perform extensions.notify_push(jsonb_build_object(
      'category', 'subgroup_invite',
      'group_id', new.group_id,
      'sender_id', new.inviter_id,
      'target_user_id', new.invitee_id,
      'entity_id', new.id,
      'title', (select s.name from public.subgroups s where s.id = new.subgroup_id)
    ));
  end if;
  return new;
end;
$$;
revoke all on function public.on_subgroup_invite_insert_notify() from public, anon, authenticated;

drop trigger if exists trg_subgroup_invite_insert_notify on public.subgroup_invites;
create trigger trg_subgroup_invite_insert_notify
  after insert on public.subgroup_invites
  for each row execute function public.on_subgroup_invite_insert_notify();

-- A leader correction changes background arrival counts; wake the scope's background control read.
create or replace function public.on_navigation_correction_notify()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.corrected_at is null
     or (tg_op = 'UPDATE' and new.corrected_at is not distinct from old.corrected_at) then
    return new;
  end if;
  perform extensions.notify_push(jsonb_build_object(
    'category', 'arrival_correction',
    'group_id', new.group_id,
    'sender_id', coalesce(new.corrected_by, new.user_id),
    'session_id', new.navigation_session_id,
    'member_id', new.user_id,
    'destination_id', new.destination_id
  ));
  return new;
end;
$$;
revoke all on function public.on_navigation_correction_notify() from public, anon, authenticated;

drop trigger if exists trg_navigation_correction_notify on public.navigation_session_history;
create trigger trg_navigation_correction_notify
  after insert or update of corrected_at on public.navigation_session_history
  for each row execute function public.on_navigation_correction_notify();

commit;
