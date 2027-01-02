with bounds as (
  select (date_trunc('day', now() at time zone 'Asia/Taipei') - interval '1 day') at time zone 'Asia/Taipei' as until
),
gatherings as (
  select s.id, s.group_id, bool_and(coalesce(h.arrived, false)) as all_arrived
  from public.navigation_sessions s
  cross join bounds b
  join public.navigation_member_states m on m.navigation_session_id = s.id
  left join public.navigation_session_history h
    on h.navigation_session_id = s.id and h.user_id = m.user_id
  where s.started_at >= b.until - interval '28 days' and s.started_at < b.until
  group by s.id, s.group_id
  having count(*) >= 2
),
members as (
  select distinct m.user_id
  from gatherings g
  join public.navigation_member_states m on m.navigation_session_id = g.id
)
select
  'north-star' as goal,
  count(distinct group_id) filter (where all_arrived) as value,
  count(distinct group_id) as n,
  count(*) filter (where all_arrived) as full_gatherings,
  count(*) as gatherings,
  (select count(*) from members) as users,
  (select to_char(until - interval '28 days', 'YYYY-MM-DD') || '..' || to_char(until - interval '1 second', 'YYYY-MM-DD') from bounds) as window
from gatherings;
