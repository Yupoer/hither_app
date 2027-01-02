with bounds as (
  select date_trunc('day', now() at time zone 'Asia/Taipei') at time zone 'Asia/Taipei' as until
),
events as (
  select e.session_id, e.user_id, e.operation, e.payload
  from public.performance_events e
  cross join bounds b
  where e.occurred_at >= b.until - interval '28 days'
    and e.occurred_at < b.until
),
excluded_sessions as (
  select distinct session_id
  from events
  where payload ->> 'platform' in ('android', 'web')
    or payload ->> 'hardwareModel' in ('arm64', 'x86_64', 'i386')
),
device_events as (
  select e.*
  from events e
  where not exists (select 1 from excluded_sessions s where s.session_id = e.session_id)
),
sessions as (
  select
    session_id,
    min(user_id::text) as user_key,
    bool_or(operation in (
      'runtime.energy.startup', 'runtime.energy.sample',
      'runtime.energy.resume', 'runtime.energy.thermal')) as foregrounded,
    bool_or(operation in ('error.js_fatal', 'error.react_render')) as fatal,
    bool_or(operation in (
      'error.api.rpc.sync_group', 'error.api.rpc.background_beat',
      'error.api.rpc.apply_core_operation_v3')
      and payload ->> 'subsystem' in ('api', 'authorization', 'registration')) as sync_failed,
    bool_or(coalesce(payload ->> 'thermalState', 'unknown') <> 'unknown') as thermal_known,
    bool_or(payload ->> 'thermalState' in ('serious', 'critical')) as overheated
  from device_events
  group by session_id
),
resumes as (
  select user_id::text as user_key, (payload ->> 'missedFrameRatio')::double precision as missed
  from device_events
  where operation = 'runtime.energy.resume'
    and jsonb_typeof(payload -> 'missedFrameRatio') = 'number'
),
results as (
  select 'stability' as goal, avg((not fatal)::int) as value, count(*) as n, count(distinct user_key) as users
  from sessions where foregrounded or fatal
  union all
  select 'core-sync', avg((not sync_failed)::int), count(*), count(distinct user_key)
  from sessions where foregrounded
  union all
  select 'resume-smoothness', avg((missed <= 0.05)::int), count(*), count(distinct user_key)
  from resumes
  union all
  select 'thermal', avg(overheated::int), count(*), count(distinct user_key)
  from sessions where thermal_known
)
select
  r.goal,
  round(r.value::numeric, 4)::double precision as value,
  r.n::int as n,
  r.users::int as users,
  to_char((b.until - interval '28 days') at time zone 'Asia/Taipei', 'YYYY-MM-DD')
    || '..' || to_char((b.until - interval '1 day') at time zone 'Asia/Taipei', 'YYYY-MM-DD') as "window"
from results r
cross join bounds b
