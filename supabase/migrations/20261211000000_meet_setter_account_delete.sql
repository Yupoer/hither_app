-- Deleting an account sets itinerary_items.meet_set_by to null through its
-- ON DELETE SET NULL foreign key. The schedule trigger used to stamp the
-- caller back into that column, so a member who had added or timed a stop
-- could not delete their account while the group still had other members.
create or replace function hither_private.refresh_meet_schedule()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if tg_op = 'UPDATE'
     and old.meet_set_by is not null and new.meet_set_by is null
     and new.meet_at is not distinct from old.meet_at
     and new.subgroup_id is not distinct from old.subgroup_id
     and new.meet_schedule_revision is not distinct from old.meet_schedule_revision
     and new.meet_schedule_occurrence_id is not distinct from old.meet_schedule_occurrence_id
     and new.meet_schedule_consumed_at is not distinct from old.meet_schedule_consumed_at then
    return new;
  end if;
  if tg_op = 'INSERT' or new.meet_at is distinct from old.meet_at
     or new.subgroup_id is distinct from old.subgroup_id
     or new.meet_set_by is distinct from old.meet_set_by then
    new.meet_set_by := coalesce((select auth.uid()), new.meet_set_by);
    new.meet_schedule_revision := case when tg_op = 'INSERT' then 1 else old.meet_schedule_revision + 1 end;
    new.meet_schedule_occurrence_id := case when new.meet_at is not null then gen_random_uuid() end;
    new.meet_schedule_consumed_at := null;
  elsif current_user in ('anon', 'authenticated') and (
    new.meet_schedule_revision is distinct from old.meet_schedule_revision
    or new.meet_schedule_occurrence_id is distinct from old.meet_schedule_occurrence_id
    or new.meet_schedule_consumed_at is distinct from old.meet_schedule_consumed_at
  ) then
    raise exception 'meet schedule occurrence is server owned' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function hither_private.refresh_meet_schedule() from public, anon, authenticated, service_role;
