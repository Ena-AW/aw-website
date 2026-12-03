-- Security hardening (December 2026)
--
-- 1. Rate limits for every Edge Function (website.rate_limit_hit), counted per
--    visitor in fixed time windows. Only the Edge Functions (service role) use it.
-- 2. Admin sign-in rules, enforced by the database and not only by the page:
--    * only accounts on the domains in website.allowed_login_domains() count as
--      website staff, even if they are listed under Users;
--    * every login session has to be approved by website.admin_login(), which
--      limits new sign-ins per account and per IP address and locks an account
--      for 30 minutes after too many. Until a session is approved (and for 12
--      hours after its last use), website.is_staff() is false for it, so row-level
--      security refuses every read and change in the admin tables.
-- 3. Atleable's job sync can no longer be run by any signed-in ATS user directly;
--    it goes through the atleable-sync Edge Function, which checks who is calling.

-- ---------------------------------------------------------------- rate limits
create table if not exists website.rate_limits (
  bucket       text not null,          -- which limit: 'apply-ip', 'contact-ip', …
  key          text not null,          -- a hash of the IP address or email, never the raw value
  window_start timestamptz not null,
  hits         integer not null default 0,
  primary key (bucket, key, window_start)
);
alter table website.rate_limits enable row level security;   -- no policies: service role only
revoke all on website.rate_limits from anon, authenticated;
grant select, insert, update, delete on website.rate_limits to service_role;

-- Counts one hit and says whether it is still within the limit (true = go ahead).
create or replace function website.rate_limit_hit(p_bucket text, p_key text, p_max integer, p_window_seconds integer)
returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  w timestamptz := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);
  n integer;
begin
  insert into website.rate_limits as r (bucket, key, window_start, hits)
  values (left(p_bucket, 40), left(p_key, 128), w, 1)
  on conflict (bucket, key, window_start) do update set hits = r.hits + 1
  returning hits into n;
  -- tidy up now and then (pg_cron is not installed in this project)
  if random() < 0.02 then
    delete from website.rate_limits where window_start < now() - interval '2 days';
  end if;
  return n <= p_max;
end;
$$;
revoke execute on function website.rate_limit_hit(text, text, integer, integer) from public, anon, authenticated;
grant execute on function website.rate_limit_hit(text, text, integer, integer) to service_role;

-- ---------------------------------------------------------------- allowed domains
-- The email domains that may use the website admin. Change this list to allow another domain.
create or replace function website.allowed_login_domains() returns text[]
language sql immutable set search_path = '' as $$
  select array['atleanworld.com', 'atlean.ai']::text[];
$$;

create or replace function website.email_allowed(p_email text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(lower(split_part(trim(p_email), '@', 2)) = any (website.allowed_login_domains())
                  and trim(p_email) ~* '^[^@\s]+@[^@\s]+$', false);
$$;
grant execute on function website.allowed_login_domains(), website.email_allowed(text) to authenticated, service_role;

-- ---------------------------------------------------------------- sign-in log and sessions
alter table website.profiles add column if not exists locked_until timestamptz;

create table if not exists website.login_attempts (
  id      bigint generated always as identity primary key,
  at      timestamptz not null default now(),
  user_id uuid,
  email   text not null default '',
  ip      text not null default '',
  ok      boolean not null,
  reason  text not null default ''
);
create index if not exists login_attempts_email_idx on website.login_attempts (email, at desc);
create index if not exists login_attempts_ip_idx on website.login_attempts (ip, at desc);
alter table website.login_attempts enable row level security;
create policy "admins read sign-ins" on website.login_attempts for select to authenticated using ((select website.is_admin()));
revoke all on website.login_attempts from anon;
grant select on website.login_attempts to authenticated;
grant select, insert, delete on website.login_attempts to service_role;

-- Login sessions approved for the admin panel (one row per Supabase login session).
create table if not exists website.admin_sessions (
  session_id  uuid primary key,
  user_id     uuid not null references auth.users (id) on delete cascade,
  ip          text not null default '',
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null
);
create index if not exists admin_sessions_user_idx on website.admin_sessions (user_id);
alter table website.admin_sessions enable row level security;   -- no policies: functions only
revoke all on website.admin_sessions from anon, authenticated;
grant select, insert, update, delete on website.admin_sessions to service_role;

-- The caller's IP address, as the Supabase API gateway passes it on.
create or replace function website.request_ip() returns text
language plpgsql stable set search_path = '' as $$
declare h json;
begin
  h := nullif(current_setting('request.headers', true), '')::json;
  return left(coalesce(nullif(h->>'cf-connecting-ip', ''),
                       nullif(trim(split_part(h->>'x-forwarded-for', ',', 1)), ''),
                       nullif(h->>'x-real-ip', ''), ''), 64);
exception when others then
  return '';
end;
$$;

-- Is the caller a website team member, signed in through an approved session?
create or replace function website.is_staff() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from website.profiles p
    join website.admin_sessions s on s.user_id = p.id
    where p.id = (select auth.uid())
      and s.session_id::text = coalesce((select auth.jwt()) ->> 'session_id', '')
      and s.expires_at > now()
      and (p.locked_until is null or p.locked_until <= now())
      and website.email_allowed((select auth.jwt()) ->> 'email')
  );
$$;

create or replace function website.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select website.is_staff()
     and exists (select 1 from website.profiles where id = (select auth.uid()) and role = 'admin');
$$;

-- 'admin', 'editor' or null, for the Edge Functions (called with the person's own login).
create or replace function website.staff_role() returns text
language sql stable security definer set search_path = '' as $$
  select case when website.is_staff() then (select role from website.profiles where id = (select auth.uid())) end;
$$;
revoke execute on function website.staff_role() from public, anon;
grant execute on function website.staff_role() to authenticated;

-- The admin panel calls this right after Google sign-in, and again every time
-- the login refreshes. A new session is checked against the limits below and,
-- when it passes, approved for 12 hours (extended on each call).
create or replace function website.admin_login() returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid    uuid := auth.uid();
  claims   jsonb := auth.jwt();
  v_sid    text := coalesce(auth.jwt() ->> 'session_id', '');
  v_em     text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_ip     text := website.request_ip();
  prof     website.profiles;
  -- limits (per 15 minutes)
  max_account integer := 5;    -- new sign-ins per account
  max_ip      integer := 20;   -- sign-in attempts per IP address
  max_failed  integer := 5;    -- refused attempts per IP address
  n integer;

begin
  if v_uid is null or v_sid !~ '^[0-9a-f-]{36}$' then
    raise exception 'Please sign in again.' using errcode = '28000';
  end if;

  -- An approved session that is still valid: just extend it (no new attempt is counted).
  update website.admin_sessions set expires_at = now() + interval '12 hours'
  where session_id = v_sid::uuid and user_id = v_uid and expires_at > now();
  if found and website.is_staff() then
    return jsonb_build_object('ok', true);
  end if;

  -- Tidy old rows now and then.
  if random() < 0.05 then
    delete from website.login_attempts where at < now() - interval '90 days';
    delete from website.admin_sessions where expires_at < now() - interval '1 day';
  end if;

  -- Too many attempts from this IP address?
  select count(*) into n from website.login_attempts where ip = v_ip and v_ip <> '' and at > now() - interval '15 minutes';
  if n >= max_ip then
    insert into website.login_attempts (user_id, email, ip, ok, reason) values (v_uid, v_em, v_ip, false, 'ip limit');
    return jsonb_build_object('ok', false, 'error', 'Too many sign-in attempts from your network. Please wait 15 minutes and try again.');
  end if;
  select count(*) into n from website.login_attempts where ip = v_ip and v_ip <> '' and not ok and at > now() - interval '15 minutes';
  if n >= max_failed then
    insert into website.login_attempts (user_id, email, ip, ok, reason) values (v_uid, v_em, v_ip, false, 'ip failures');
    return jsonb_build_object('ok', false, 'error', 'Too many refused sign-ins from your network. Please wait 15 minutes and try again.');
  end if;

  -- Only allowed domains, with an email Google has verified.
  if not website.email_allowed(v_em) or coalesce(claims -> 'user_metadata' ->> 'email_verified', 'true') = 'false' then
    insert into website.login_attempts (user_id, email, ip, ok, reason) values (v_uid, v_em, v_ip, false, 'domain');
    return jsonb_build_object('ok', false, 'error', format('Only %s accounts can use the website admin.', array_to_string(website.allowed_login_domains(), ' / ')));
  end if;

  select * into prof from website.profiles where id = v_uid;
  if prof.id is null then
    insert into website.login_attempts (user_id, email, ip, ok, reason) values (v_uid, v_em, v_ip, false, 'not staff');
    return jsonb_build_object('ok', false, 'error', 'Your Atlean account does not have access to the website admin yet. Ask an admin to add you under Users.');
  end if;

  if prof.locked_until is not null and prof.locked_until > now() then
    insert into website.login_attempts (user_id, email, ip, ok, reason) values (v_uid, v_em, v_ip, false, 'locked');
    return jsonb_build_object('ok', false, 'error', format('This account is locked after too many sign-ins. Try again after %s (UTC).', to_char(prof.locked_until at time zone 'UTC', 'HH24:MI')));
  end if;

  -- Too many new sign-ins for this account: lock it for 30 minutes.
  select count(*) into n from website.login_attempts where email = v_em and at > now() - interval '15 minutes';
  if n >= max_account then
    update website.profiles set locked_until = now() + interval '30 minutes' where id = v_uid;
    insert into website.login_attempts (user_id, email, ip, ok, reason) values (v_uid, v_em, v_ip, false, 'account limit');
    return jsonb_build_object('ok', false, 'error', 'Too many sign-ins for this account. It is locked for 30 minutes.');
  end if;

  insert into website.login_attempts (user_id, email, ip, ok, reason) values (v_uid, v_em, v_ip, true, 'ok');
  insert into website.admin_sessions (session_id, user_id, ip, expires_at)
  values (v_sid::uuid, v_uid, v_ip, now() + interval '12 hours')
  on conflict (session_id) do update set expires_at = excluded.expires_at, ip = excluded.ip
    where website.admin_sessions.user_id = excluded.user_id;
  return jsonb_build_object('ok', true);
end;
$$;
revoke execute on function website.admin_login() from public, anon;
grant execute on function website.admin_login() to authenticated;

-- Signing out ends the session's approval.
create or replace function website.admin_logout() returns void
language sql volatile security definer set search_path = '' as $$
  delete from website.admin_sessions
  where user_id = (select auth.uid()) and session_id::text = coalesce((select auth.jwt()) ->> 'session_id', '');
$$;
revoke execute on function website.admin_logout() from public, anon;
grant execute on function website.admin_logout() to authenticated;

-- ---------------------------------------------------------------- team: allowed domains only
create or replace function website.grant_access(p_email text, p_role text default 'editor', p_name text default null)
returns website.profiles
language plpgsql security definer set search_path = '' as $$
declare
  u auth.users;
  result website.profiles;
begin
  if not website.is_admin() then
    raise exception 'Only admins can give access.' using errcode = '42501';
  end if;
  if not website.email_allowed(p_email) then
    raise exception 'Only % addresses can be given access.', array_to_string(website.allowed_login_domains(), ' / ') using errcode = '22023';
  end if;
  select * into u from auth.users where lower(email) = lower(trim(p_email)) limit 1;
  if u.id is null then
    raise exception 'No Atlean login uses %. They need an Atleable account first.', p_email using errcode = 'P0002';
  end if;
  insert into website.profiles (id, email, full_name, role)
  values (u.id, lower(u.email),
          left(coalesce(nullif(trim(p_name), ''), u.raw_user_meta_data->>'full_name', u.raw_user_meta_data->>'name', split_part(u.email, '@', 1)), 120),
          case when p_role = 'admin' then 'admin' else 'editor' end)
  on conflict (id) do update set role = excluded.role, full_name = excluded.full_name
  returning * into result;
  return result;
end;
$$;

-- People can't change their own email or lock state from the panel; admins can unlock others.
-- (current_user is 'authenticated' only for changes sent from the panel, not
-- for website.admin_login(), which runs as the owner and may set a lock.)
create or replace function website.profiles_guard() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if current_user = 'authenticated' then
    new.email := old.email;
    new.id := old.id;
    if new.locked_until is distinct from old.locked_until and new.locked_until is not null then
      new.locked_until := old.locked_until;    -- the panel may only clear a lock
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists profiles_guard on website.profiles;
create trigger profiles_guard before update on website.profiles for each row execute function website.profiles_guard();

-- ---------------------------------------------------------------- Atleable sync: Edge Function only
revoke execute on function website.sync_atleable_jobs() from authenticated, anon, public;
grant execute on function website.sync_atleable_jobs() to service_role;
