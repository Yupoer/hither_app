-- A member can tell the scope they will reach the gathering point late.
create or replace function public.core_v3_enqueue_notification(
  p_operation_id uuid,
  p_group_id uuid,
  p_sender_id uuid,
  p_scope_subgroup_id uuid,
  p_payload jsonb,
  p_received_at timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sender_role text;
  v_category text;
  v_target_role text;
  v_target record;
  v_candidate_ids uuid[] := '{}'::uuid[];
  v_candidate_count integer;
  v_targets integer := 0;
  v_ids jsonb := '[]'::jsonb;
  v_expires timestamptz;
  v_pref boolean;
  v_row public.core_notification_outbox%rowtype;
  v_request public.commands%rowtype;
  v_notification_payload jsonb := p_payload;
begin
  if hither_private.command_push_payload_fits(p_payload) is not true then
    raise exception 'command payload is too large' using errcode = '22023';
  end if;
  if p_payload->>'type' is null or p_payload->>'type' not in (
    'gather', 'find_gathering', 'depart', 'rest', 'be_careful',
    'go_left', 'go_right', 'stop', 'hurry_up', 'need_restroom',
    'need_break', 'need_help', 'request_help', 'found_something',
    'request_start', 'running_late', 'custom'
  ) then
    raise exception 'invalid command type' using errcode = '22023';
  end if;

  select m.role into v_sender_role
  from public.memberships m
  where m.group_id = p_group_id and m.user_id = p_sender_id;
  if not found then
    raise exception 'sender is not a group member' using errcode = '42501';
  end if;
  if p_payload->>'type' in (
       'gather', 'find_gathering', 'depart', 'rest', 'be_careful',
       'go_left', 'go_right', 'stop', 'hurry_up'
     ) and v_sender_role <> 'leader' then
    raise exception 'leader command requires leader membership' using errcode = '42501';
  end if;
  if not hither_private.claim_command_push_budget(p_group_id, p_sender_id, false) then
    raise exception 'command quota exceeded' using errcode = '22023';
  end if;

  v_category := case
    when p_payload->>'type' = 'request_start' and p_payload ? 'destinationId'
      then 'follower_requests'
    when v_sender_role = 'leader' then 'leader_commands'
    else 'follower_requests'
  end;
  v_target_role := case when p_payload->>'type' = 'request_start'
                        then 'leader' else 'member' end;
  v_expires := least(
    coalesce(p_received_at, now()) + interval '5 minutes',
    coalesce(nullif(p_payload->>'expiresAt', '')::timestamptz,
             coalesce(p_received_at, now()) + interval '5 minutes')
  );
  if p_payload->>'type' = 'request_start' and p_payload ? 'destinationId' then
    v_request := hither_private.persist_gathering_start(
      p_operation_id, p_group_id, p_sender_id, (p_payload->>'destinationId')::uuid
    );
    v_notification_payload := p_payload || jsonb_build_object('message', v_request.message);
  end if;
  if hither_private.command_push_payload_fits(v_notification_payload) is not true then
    raise exception 'command payload is too large' using errcode = '22023';
  end if;
  -- Clients may shorten the delivery window, but cannot extend it beyond five
  -- minutes. Expired operations retain their idempotent receipt without push work.
  if v_expires <= coalesce(p_received_at, now()) then
    return jsonb_build_object(
      'category', v_category,
      'targetRole', v_target_role,
      'targetCount', 0,
      'notificationIds', '[]'::jsonb,
      'expiresAt', v_expires,
      'expired', true
    );
  end if;

  select coalesce(array_agg(candidate.user_id), '{}'::uuid[])
  into v_candidate_ids
  from (
    select m.user_id
    from public.memberships m
    where m.group_id = p_group_id
      and m.user_id <> p_sender_id
      and (
        (v_request.id is not null and m.user_id = v_request.target_user_id)
        or (
          v_request.id is null
          and (p_scope_subgroup_id is null or m.subgroup_id = p_scope_subgroup_id or m.role = 'leader')
          and (
            (p_payload->>'type' = 'request_start' and m.role = 'leader')
            or ((p_payload->>'type') is distinct from 'request_start' and not coalesce(m.solo, false))
          )
        )
      )
    limit 5
  ) candidate;
  v_candidate_count := cardinality(v_candidate_ids);
  -- join_group caps groups at five members, so one sender can have at most
  -- four recipients. Reject legacy or privileged over-cap groups before fan-out.
  if v_candidate_count > 4 then
    raise exception 'command recipient limit exceeded' using errcode = 'P0001';
  end if;

  if p_payload->>'type' = 'need_help' then
    insert into public.commands (id, group_id, sender_id, type, created_at, core_delivery)
    values (p_operation_id, p_group_id, p_sender_id, 'need_help', p_received_at, true);
  end if;

  for v_target in
    select m.user_id, m.role, m.subgroup_id
    from public.memberships m
    where m.group_id = p_group_id and m.user_id = any(v_candidate_ids)
  loop
    select case v_category
      when 'leader_commands' then coalesce(np.leader_commands, true)
      when 'follower_requests' then coalesce(np.follower_requests, true)
      else coalesce(np.journey, true)
    end into v_pref
    from public.notification_preferences np
    where np.user_id = v_target.user_id;
    if coalesce(v_pref, true) then
      insert into public.core_notification_outbox(
        operation_id, group_id, sender_id, target_user_id,
        category, target_role, payload, created_at, expires_at
      ) values (
        p_operation_id, p_group_id, p_sender_id, v_target.user_id,
        v_category, case when v_target.role = 'leader' then 'leader' else 'member' end,
        coalesce(v_notification_payload, '{}'::jsonb) || jsonb_build_object(
          'category', v_category,
          'groupId', p_group_id::text,
          'senderId', p_sender_id::text,
          'targetUserId', v_target.user_id::text,
          'expiresAt', v_expires
        ),
        coalesce(p_received_at, now()), v_expires
      )
      on conflict (operation_id, target_user_id) do nothing
      returning * into v_row;
      if found then
        v_targets := v_targets + 1;
        v_ids := v_ids || jsonb_build_array(v_row.id::text);
        begin
          -- Older send-push deployments consume flat routing fields while the
          -- complete command remains nested for current deployments.
          perform extensions.notify_push(jsonb_build_object(
            'type', v_row.payload->>'type',
            'message', v_row.payload->>'message',
            'latitude', v_row.payload->'latitude',
            'longitude', v_row.payload->'longitude',
            'expires_at', v_row.expires_at,
            'entity_id', v_row.operation_id,
            'operation_id', v_row.operation_id,
            'category', v_row.category,
            'group_id', v_row.group_id,
            'sender_id', v_row.sender_id,
            'target_user_id', v_row.target_user_id,
            'payload', v_row.payload
          ));
          update public.core_notification_outbox
          set delivery_status = 'attempted', attempted_at = now()
          where id = v_row.id and delivery_status = 'queued';
        exception when others then
          update public.core_notification_outbox
          set delivery_status = 'attempted', attempted_at = now()
          where id = v_row.id and delivery_status = 'queued';
        end;
      end if;
    end if;
  end loop;
  return jsonb_build_object(
    'category', v_category,
    'targetRole', v_target_role,
    'targetCount', v_targets,
    'notificationIds', v_ids,
    'expiresAt', v_expires
  );
end;
$$;
revoke all on function public.core_v3_enqueue_notification(
  uuid, uuid, uuid, uuid, jsonb, timestamptz
) from public, anon, authenticated;
