-- meet_at is the time the scope departs toward this stop. When the scope is
-- still gathering at another stop, the scheduled start waits for everyone to
-- arrive there instead of replacing that session and marking stragglers missed.
alter table public.itinerary_items add column meet_hold_pushed_at timestamptz;

comment on column public.itinerary_items.meet_hold_pushed_at is
  'When the meet_start_held push for the current schedule occurrence was sent to the setter.';

create or replace function hither_private.refresh_meet_schedule()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if tg_op = 'UPDATE'
     and old.meet_set_by is not null and new.meet_set_by is null
     and new.meet_at is not distinct from old.meet_at
     and new.subgroup_id is not distinct from old.subgroup_id
     and new.meet_schedule_revision is not distinct from old.meet_schedule_revision
     and new.meet_schedule_occurrence_id is not distinct from old.meet_schedule_occurrence_id
     and new.meet_schedule_consumed_at is not distinct from old.meet_schedule_consumed_at
     and new.meet_hold_pushed_at is not distinct from old.meet_hold_pushed_at then
    return new;
  end if;
  if tg_op = 'INSERT' or new.meet_at is distinct from old.meet_at
     or new.subgroup_id is distinct from old.subgroup_id
     or new.meet_set_by is distinct from old.meet_set_by then
    new.meet_set_by := coalesce((select auth.uid()), new.meet_set_by);
    new.meet_schedule_revision := case when tg_op = 'INSERT' then 1 else old.meet_schedule_revision + 1 end;
    new.meet_schedule_occurrence_id := case when new.meet_at is not null then gen_random_uuid() end;
    new.meet_schedule_consumed_at := null;
    new.meet_hold_pushed_at := null;
  elsif current_user in ('anon', 'authenticated') and (
    new.meet_schedule_revision is distinct from old.meet_schedule_revision
    or new.meet_schedule_occurrence_id is distinct from old.meet_schedule_occurrence_id
    or new.meet_schedule_consumed_at is distinct from old.meet_schedule_consumed_at
    or new.meet_hold_pushed_at is distinct from old.meet_hold_pushed_at
  ) then
    raise exception 'meet schedule occurrence is server owned' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function hither_private.refresh_meet_schedule() from public, anon, authenticated, service_role;

create or replace function public.process_meet_time_pushes()
returns integer language plpgsql security definer set search_path = '' as $$
declare
  r record;
  v_item public.itinerary_items%rowtype;
  v_gathering public.navigation_sessions%rowtype;
  v_waiting integer;
  v_result jsonb;
  v_count integer := 0;
begin
  for r in select i.id, i.group_id, i.subgroup_id, i.meet_set_by
    from public.itinerary_items i
    where i.meet_at > now() - interval '2 hours'
      and i.meet_at <= now() + make_interval(mins => i.meet_red_minutes)
      and i.meet_schedule_occurrence_id is not null
      and i.meet_schedule_consumed_at is null
    order by i.meet_at, i.id
  loop
    perform 1 from public.memberships m
      where m.group_id = r.group_id and m.user_id = r.meet_set_by for key share;
    perform pg_advisory_xact_lock(hashtext(r.group_id::text || ':v3:' || coalesce(r.subgroup_id::text, 'main')));
    select * into v_item from public.itinerary_items where id = r.id for update;
    if not found or v_item.meet_at is null or v_item.meet_schedule_consumed_at is not null
       or v_item.meet_schedule_occurrence_id is null
       or v_item.meet_at <= now() - interval '2 hours'
       or v_item.closed_at is not null or v_item.day is null
       or v_item.latitude is null or v_item.longitude is null
       or v_item.subgroup_id is distinct from r.subgroup_id
       or v_item.meet_set_by is null
       or not hither_private.can_manage_itinerary_scope_actor(v_item.group_id, v_item.subgroup_id, v_item.meet_set_by) then
      continue;
    end if;
    if v_item.meet_at > now() then
      if v_item.meet_warn_pushed_at is null
         and now() >= v_item.meet_at - make_interval(mins => v_item.meet_red_minutes) then
        perform extensions.notify_push(jsonb_build_object(
          'category', 'meet_warning', 'group_id', v_item.group_id,
          'sender_id', v_item.meet_set_by, 'destination_id', v_item.id,
          'title', v_item.title, 'meet_at', v_item.meet_at,
          'minutes', greatest(0, ceil(extract(epoch from (v_item.meet_at - now())) / 60.0)::integer)));
        update public.itinerary_items set meet_warn_pushed_at = now() where id = v_item.id;
        v_count := v_count + 1;
      end if;
      continue;
    end if;
    if exists (select 1 from public.navigation_sessions s
       where s.group_id = v_item.group_id
         and s.scope_key = coalesce(v_item.subgroup_id::text, 'main')
         and s.status = 'active' and s.destination_id = v_item.id) then
      update public.itinerary_items set meet_schedule_consumed_at = now(), meet_due_pushed_at = now()
        where id = v_item.id;
      continue;
    end if;
    select * into v_gathering from public.navigation_sessions s
      where s.group_id = v_item.group_id
        and s.scope_key = coalesce(v_item.subgroup_id::text, 'main')
        and s.status = 'active'
      order by s.started_at desc limit 1;
    if found then
      select count(*)::integer into v_waiting
        from public.navigation_member_states n
        join public.memberships m on m.group_id = v_gathering.group_id and m.user_id = n.user_id
        where n.navigation_session_id = v_gathering.id
          and n.local_status not in ('arrived', 'cancelled')
          and not m.solo;
      if v_waiting > 0 then
        if v_item.meet_hold_pushed_at is null then
          perform extensions.notify_push(jsonb_build_object(
            'category', 'meet_start_held', 'group_id', v_item.group_id,
            'sender_id', v_item.meet_set_by, 'target_user_id', v_item.meet_set_by,
            'destination_id', v_item.id, 'title', v_item.title,
            'origin_title', v_gathering.destination_name,
            'count', v_waiting, 'meet_at', v_item.meet_at));
          update public.itinerary_items set meet_hold_pushed_at = now() where id = v_item.id;
          v_count := v_count + 1;
        end if;
        continue;
      end if;
    end if;
    v_result := hither_private.apply_core_operation_actor(
      v_item.meet_schedule_occurrence_id, v_item.group_id, v_item.meet_set_by,
      'active_gathering', v_item.group_id::text, 0, 'start_gathering',
      jsonb_build_object('destinationId', v_item.id,
        'navigationRequestId', v_item.meet_schedule_occurrence_id,
        'scope', case when v_item.subgroup_id is null then 'main' else 'subgroup' end,
        'scopeSubgroupId', v_item.subgroup_id, 'occurredAt', v_item.meet_at),
      v_item.meet_schedule_revision, '{}'::uuid[], v_item.meet_at, 'scheduled');
    if v_result->>'status' in ('accepted', 'duplicate') then
      update public.itinerary_items set meet_schedule_consumed_at = now(), meet_due_pushed_at = now()
        where id = v_item.id;
      v_count := v_count + 1;
    else
      raise warning 'Scheduled navigation occurrence % not accepted: %', v_item.meet_schedule_occurrence_id, v_result;
    end if;
  end loop;
  return v_count;
end;
$$;
revoke all on function public.process_meet_time_pushes() from public, anon, authenticated;
grant execute on function public.process_meet_time_pushes() to service_role;
