-- Website analytics: an anonymous visit counter for the admin's Analytics tab.
--
-- The public site (assets/js/track.js) sends one note per page view to the
-- website-track Edge Function, which writes a row here with the service role.
-- No cookies, no IP addresses: "visitor" is a hash of IP + browser + a secret
-- salt + the date, so the same person counts once per day and can't be followed
-- from one day to the next. Rows older than 13 months are deleted every night.
--
-- Staff read the numbers only through website.analytics_summary(); the table
-- itself has no policies, so nothing but the service role can touch it.

create table if not exists website.page_views (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  path text not null check (length(path) <= 200),
  referrer text check (length(referrer) <= 100),     -- the other site's host name only, e.g. www.google.com
  source text check (length(source) <= 60),          -- ?utm_source=… when a link carries one
  device text check (device in ('phone', 'tablet', 'desktop')),
  country text check (length(country) = 2),
  visitor text not null check (length(visitor) <= 64)
);
create index if not exists page_views_at_idx on website.page_views (at);
alter table website.page_views enable row level security;
revoke all on website.page_views from anon, authenticated;

-- Everything the Analytics tab shows, for the days p_from to p_to (Lisbon time, both included).
create or replace function website.analytics_summary(p_from date, p_to date)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  result jsonb;
begin
  if not website.is_staff() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_to < p_from or p_to - p_from > 400 then
    raise exception 'choose up to 400 days' using errcode = '22023';
  end if;

  with v as (
    select pv.*, (pv.at at time zone 'Europe/Lisbon')::date as day
    from website.page_views pv
    where pv.at >= (p_from::timestamp at time zone 'Europe/Lisbon')
      and pv.at <  ((p_to + 1)::timestamp at time zone 'Europe/Lisbon')
  ),
  -- a visit's first page of the day, to tell where people arrived from
  firsts as (
    select distinct on (visitor, day) visitor, day, referrer, source from v order by visitor, day, at
  )
  select jsonb_build_object(
    'views',    (select count(*) from v),
    'visitors', (select count(distinct (visitor, day)) from v),
    'job_views', (select count(*) from v where path ~ '^/jobs/[^/]+/?$'),
    'days', coalesce((
      select jsonb_agg(jsonb_build_object('day', d.day::date, 'views', coalesce(x.views, 0), 'visitors', coalesce(x.visitors, 0)) order by d.day)
      from generate_series(p_from, p_to, interval '1 day') as d(day)
      left join (select day, count(*) as views, count(distinct visitor) as visitors from v group by day) x on x.day = d.day::date
    ), '[]'::jsonb),
    'pages', coalesce((
      select jsonb_agg(t) from (
        select path, count(*) as views, count(distinct (visitor, day)) as visitors
        from v group by path order by views desc, path limit 25
      ) t
    ), '[]'::jsonb),
    'sources', coalesce((
      select jsonb_agg(t) from (
        select coalesce(nullif(source, ''), nullif(referrer, ''), 'Direct') as name, count(*) as visitors
        from firsts group by 1 order by visitors desc, name limit 15
      ) t
    ), '[]'::jsonb),
    'devices', coalesce((
      select jsonb_agg(t) from (
        select coalesce(device, 'unknown') as name, count(distinct (visitor, day)) as visitors
        from v group by 1 order by visitors desc
      ) t
    ), '[]'::jsonb),
    'countries', coalesce((
      select jsonb_agg(t) from (
        select country as name, count(distinct (visitor, day)) as visitors
        from v where country is not null group by 1 order by visitors desc limit 15
      ) t
    ), '[]'::jsonb)
  ) into result;
  return result;
end;
$$;
revoke execute on function website.analytics_summary(date, date) from public, anon;
grant execute on function website.analytics_summary(date, date) to authenticated;

-- Nightly clean-up: keep 13 months.
do $do$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'website-analytics-cleanup';
    perform cron.schedule('website-analytics-cleanup', '17 3 * * *',
      $cron$delete from website.page_views where at < now() - interval '13 months'$cron$);
  end if;
end
$do$;
