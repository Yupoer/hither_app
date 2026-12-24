alter table public.groups
  add column manual_completion boolean not null default false;

create function hither_private.navigation_session_all_arrived(p_session_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(bool_and(exists (
    select 1 from public.destination_arrivals a
    where a.destination_id = s.destination_id
      and a.user_id = m.user_id
      and a.navigation_session_id = s.id
      and a.arrived_at is not null
  )), false)
  from public.navigation_sessions s
  join public.navigation_member_states n on n.navigation_session_id = s.id
  join public.memberships m on m.group_id = s.group_id
    and m.user_id = n.user_id
    and m.subgroup_id is not distinct from s.scope_subgroup_id
    and not coalesce(m.solo, false)
  where s.id = p_session_id;
$$;
revoke all on function hither_private.navigation_session_all_arrived(uuid)
  from public, anon, authenticated, service_role;

create function hither_private.auto_complete_arrived_sessions(p_group_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_candidate record;
  v_session public.navigation_sessions%rowtype;
  v_leader_id uuid;
  v_member record;
  v_result jsonb;
begin
  for v_candidate in
    select s.id, s.scope_key
    from public.navigation_sessions s
    join public.groups g on g.id = s.group_id
    where s.group_id = p_group_id
      and s.status = 'active'
      and not g.manual_completion
      and hither_private.navigation_session_all_arrived(s.id)
    order by s.scope_key
  loop
    begin
      perform pg_advisory_xact_lock(hashtext(p_group_id::text || ':v3:' || v_candidate.scope_key));
      select s.* into v_session
      from public.navigation_sessions s
      join public.groups g on g.id = s.group_id
      where s.id = v_candidate.id
        and s.status = 'active'
        and not g.manual_completion
      for update of s;
      if not found or not hither_private.navigation_session_all_arrived(v_session.id) then
        continue;
      end if;

      select m.user_id into v_leader_id
      from public.memberships m
      where m.group_id = p_group_id
        and hither_private.can_manage_itinerary_scope_actor(
          p_group_id, v_session.scope_subgroup_id, m.user_id)
      order by (m.subgroup_id is not distinct from v_session.scope_subgroup_id) desc, m.user_id
      limit 1;
      if not found then
        continue;
      end if;

      v_result := hither_private.apply_core_operation_actor(
        gen_random_uuid(), p_group_id, v_leader_id,
        'itinerary', p_group_id::text, 0, 'complete_destination',
        jsonb_build_object(
          'destinationId', v_session.destination_id,
          'sessionId', v_session.id,
          'reason', 'all_arrived',
          'scopeSubgroupId', v_session.scope_subgroup_id
        ),
        1
      );
      if v_result->>'status' is distinct from 'accepted' then
        raise exception 'completion not accepted: %', v_result;
      end if;

      for v_member in
        select m.user_id
        from public.navigation_member_states n
        join public.memberships m on m.group_id = p_group_id and m.user_id = n.user_id
        where n.navigation_session_id = v_session.id
          and m.subgroup_id is not distinct from v_session.scope_subgroup_id
          and not coalesce(m.solo, false)
      loop
        perform extensions.notify_push(jsonb_build_object(
          'category', 'journey',
          'status', 'gathering_completed',
          'group_id', p_group_id,
          'sender_id', v_leader_id,
          'target_user_id', v_member.user_id,
          'entity_id', v_session.id,
          'session_id', v_session.id,
          'version', v_session.version + 1,
          'destination_id', v_session.destination_id,
          'title', v_session.destination_name,
          'message', '所有人都到了，' || coalesce(nullif(v_session.destination_name, ''), '集合點') || '已自動完成'
        ));
      end loop;
    exception when others then
      raise warning 'Automatic completion of navigation session % failed: %', v_candidate.id, sqlerrm;
    end;
  end loop;
end;
$$;
revoke all on function hither_private.auto_complete_arrived_sessions(uuid)
  from public, anon, authenticated, service_role;

create or replace function public.apply_core_operation_v3(
  p_operation_id uuid,
  p_group_id uuid,
  p_actor_id uuid,
  p_entity_type text,
  p_entity_id text,
  p_entity_version integer,
  p_operation_type text,
  p_payload jsonb,
  p_sequence bigint,
  p_dependency_ids uuid[] default '{}'::uuid[],
  p_created_at timestamptz default now()
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_uid uuid := (select auth.uid());
  v_payload jsonb := p_payload;
  v_result jsonb;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  if p_actor_id is null or p_actor_id <> v_uid then
    return jsonb_build_object('status', 'conflict', 'operation_id', p_operation_id,
      'conflict', jsonb_build_object('code', 'account_changed', 'message', 'operation actor does not match auth.uid()'));
  end if;
  if p_operation_type is distinct from 'send_command' then
    v_result := hither_private.apply_core_operation_actor(p_operation_id, p_group_id, v_uid,
      p_entity_type, p_entity_id, p_entity_version, p_operation_type, p_payload,
      p_sequence, p_dependency_ids, p_created_at);
    if p_operation_type in ('record_arrival', 'leader_correct_arrival', 'set_solo')
       and v_result->>'status' in ('accepted', 'duplicate') then
      perform hither_private.auto_complete_arrived_sessions(p_group_id);
    end if;
    return v_result;
  end if;

  -- Older accepted commands can replay their original payload. New oversized
  -- commands store only a bounded identity for validation receipts and retries.
  if jsonb_typeof(p_payload) = 'object'
     and not hither_private.command_push_payload_fits(p_payload)
     and not exists (
       select 1 from public.core_operations o
       where o.operation_id = p_operation_id and o.status = 'accepted'
     ) then
    v_payload := jsonb_build_object('_oversizedCommandDigest',
      encode(sha256(convert_to((p_payload - 'rebase')::text, 'UTF8')), 'hex'));
  end if;

  begin
    return hither_private.apply_core_operation_actor(p_operation_id, p_group_id, v_uid,
      p_entity_type, p_entity_id, p_entity_version, p_operation_type, v_payload,
      p_sequence, p_dependency_ids, p_created_at);
  exception when sqlstate 'HC001' then
    -- Quota conflicts must roll back the command without changing its receipt.
    return jsonb_build_object('status', 'conflict', 'operation_id', p_operation_id,
      'conflict', jsonb_build_object('code', 'validation', 'message', 'command quota exceeded'));
  end;
end;
$function$;

create or replace function public.record_destination_arrival(
  p_group_id uuid,
  p_destination_id uuid,
  p_user_id uuid,
  p_source text,
  p_marked_by uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_arrival_id uuid;
  v_destination public.itinerary_items;
begin
  select * into v_destination from public.itinerary_items
  where id = p_destination_id and group_id = p_group_id for update;
  if not found then raise exception 'destination not found' using errcode = 'P0002'; end if;

  insert into public.destination_arrivals(
    group_id, destination_id, user_id, source, marked_by
  ) values (p_group_id, p_destination_id, p_user_id, p_source, p_marked_by)
  on conflict (destination_id, user_id) do nothing
  returning id into v_arrival_id;

  if v_arrival_id is not null then
    insert into public.visited_waypoints(
      user_id, group_id, arrival_id, destination_id, name, latitude, longitude
    ) values (
      p_user_id, p_group_id, v_arrival_id, p_destination_id,
      v_destination.title, v_destination.latitude, v_destination.longitude
    )
    on conflict (group_id, destination_id, user_id)
      where destination_id is not null and group_id is not null
    do update set arrival_id = excluded.arrival_id, arrived_at = excluded.arrived_at;
  end if;
  if v_destination.closed_at is null
    and not exists (select 1 from public.groups g where g.id = p_group_id and g.manual_completion)
    and exists (select 1 from public.memberships m where m.group_id = p_group_id
      and m.subgroup_id is not distinct from v_destination.subgroup_id)
    and not exists (select 1 from public.memberships m where m.group_id = p_group_id
      and m.subgroup_id is not distinct from v_destination.subgroup_id
      and not exists (select 1 from public.destination_arrivals a
        where a.destination_id = p_destination_id and a.user_id = m.user_id))
  then
    perform public.complete_gathering_stop(p_group_id, p_destination_id);
  end if;
  return v_arrival_id;
end;
$$;

create function extensions.set_manual_completion(p_group_id uuid, p_enabled boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not hither_private.can_manage_itinerary_scope_actor(p_group_id, null, (select auth.uid())) then
    raise exception 'not_leader' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtext(p_group_id::text || ':v3:main'));
  update public.groups set manual_completion = p_enabled where id = p_group_id;
  perform hither_private.auto_complete_arrived_sessions(p_group_id);
end;
$$;
revoke all on function extensions.set_manual_completion(uuid, boolean) from public, anon;
grant execute on function extensions.set_manual_completion(uuid, boolean) to authenticated;

create function public.set_manual_completion(p_group_id uuid, p_enabled boolean)
returns void
language sql
security invoker
set search_path = ''
as $$
  select extensions.set_manual_completion(p_group_id, p_enabled);
$$;
revoke all on function public.set_manual_completion(uuid, boolean) from public, anon;
grant execute on function public.set_manual_completion(uuid, boolean) to authenticated;
