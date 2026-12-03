-- Screening questions on the website's apply form.
--
-- Atleable keeps a job's screening questions in public.job_extras.questions
-- (a JSON list; which answers disqualify is marked on them). The sync now
-- copies them into website.jobs.questions WITHOUT those marks, so the job
-- page can ask them and nobody can read which answer knocks an applicant out.
-- A change to the questions alone counts as an update, so the site rebuilds.
--
-- Safe to run again.

alter table website.jobs add column if not exists questions jsonb not null default '[]'::jsonb;

-- What an applicant may see of Atleable's questions (as Atleable's own
-- job_questions.public_questions): id, type, text, required, the choices'
-- ids and text, and for multiple choice whether one or several may be picked.
create or replace function website.public_questions(q json)
returns jsonb
language sql immutable set search_path = '' as $$
  select coalesce(jsonb_agg(
           jsonb_strip_nulls(jsonb_build_object(
             'id', x->>'id',
             'type', x->>'type',
             'body', x->>'body',
             'required', coalesce((x->>'required')::boolean, false),
             'single_answer', case when x->>'type' = 'multiple_choice'
                                   then coalesce((x->>'single_answer')::boolean, true) end,
             'choices', case when x->>'type' in ('multiple_choice', 'dropdown') then
                          (select coalesce(jsonb_agg(jsonb_build_object('id', c->>'id', 'body', c->>'body') order by m), '[]'::jsonb)
                           from json_array_elements(coalesce(x->'choices', '[]'::json)) with ordinality as cc(c, m))
                        end))
           order by n), '[]'::jsonb)
  from json_array_elements(case when json_typeof(q) = 'array' then q else '[]'::json end) with ordinality as qq(x, n)
  where coalesce(x->>'id', '') <> '' and coalesce(trim(x->>'body'), '') <> '';
$$;
revoke execute on function website.public_questions(json) from anon, public;
grant execute on function website.public_questions(json) to authenticated, service_role;

create or replace function website.sync_atleable_jobs()
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  rule text := website.atleable_rule();
  r record;
  listed boolean;
  new_status text;
  s text;
  loc text;
  ctry text;
  qs jsonb;
  added int := 0;
  changed int := 0;
  closed int := 0;
begin
  if not (website.is_staff() or coalesce((select auth.role()), '') = 'service_role') then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;

  for r in
    select j.id, j.title, j.shortcode, j.state, j.language, j.market, j.location, j.work_model,
           j.description, j.updated_at, coalesce(c.is_marketing, false) as is_marketing,
           e.employment_type, e.locations, e.questions,
           w.id as wid, w.status as wstatus, w.atleable_state, w.atleable_updated_at,
           w.language as wlanguage, w.questions as wquestions
    from public.jobs j
    left join public.clients c on c.id = j.client_id
    left join public.job_extras e on e.job_id = j.id
    left join website.jobs w on w.atleable_id = j.id::text
    where w.id is not null or j.state = 'published'
  loop
    listed := r.state = 'published' and (rule <> 'mkt' or r.is_marketing);
    -- A job in several places (Atleable's job_extras.locations, main first):
    -- "Athens, Greece · Lisbon, Portugal". The country and slug follow the main one.
    if json_array_length(coalesce(r.locations, '[]'::json)) > 1 then
      select string_agg(trim(p), ' · ' order by n) into loc
      from json_array_elements_text(r.locations) with ordinality as x(p, n)
      where trim(p) <> '';
    else
      loc := coalesce(nullif(trim(r.location), ''), nullif(trim(r.market), ''), '');
    end if;
    qs := website.public_questions(r.questions);
    ctry := coalesce(nullif(trim(r.market), ''), nullif(trim(split_part(split_part(loc, ' · ', 1), ',', -1)), ''), '');

    if r.wid is null then
      continue when not listed;
      s := coalesce(nullif(website.slugify(r.title), ''), 'job');
      if exists (select 1 from website.jobs where slug = s) then
        s := s || '-' || website.slugify(r.shortcode);
      end if;
      insert into website.jobs (
        slug, title, description, location, location_slug, country, language, position,
        employment_type, work_model, status, source, atleable_id, atleable_state, atleable_updated_at, questions)
      values (
        s, r.title, coalesce(r.description, ''), loc,
        website.slugify(split_part(split_part(loc, ' · ', 1), ',', 1) || case when ctry <> '' then '-' || ctry else '' end),
        ctry, website.language_from(r.language, r.title),
        case when r.title ~* 'sales' then 'Sales'
             when r.title ~* 'marketing|social media|content' then 'Marketing'
             when r.title ~* 'technical|tech support|\mit\M' then 'Technical Support'
             else 'Customer Support' end,
        case when r.employment_type ~* 'part' then 'Part-time'
             when r.employment_type ~* 'contract|temp' then 'Contract'
             when r.employment_type ~* 'intern' then 'Internship'
             else 'Full-time' end,
        case lower(replace(coalesce(r.work_model, ''), '-', '_'))
             when 'remote' then 'Remote' when 'hybrid' then 'Hybrid' else 'On-site' end,
        case when rule = 'manual' then 'draft' else 'published' end,
        'atleable', r.id::text, r.state, r.updated_at, qs);
      added := added + 1;
      continue;
    end if;

    -- Status follows Atleable only when Atleable's state changes, so the
    -- team can still hide a job here without it coming straight back.
    new_status := r.wstatus;
    if r.atleable_state is distinct from r.state then
      new_status := case when not listed then 'closed'
                         when rule = 'manual' then r.wstatus
                         else 'published' end;
    end if;

    if r.atleable_updated_at is distinct from r.updated_at or new_status <> r.wstatus
       or r.wquestions is distinct from qs then
      update website.jobs set
        title           = r.title,
        description     = coalesce(r.description, ''),
        location        = loc,
        location_slug   = website.slugify(split_part(split_part(loc, ' · ', 1), ',', 1) || case when ctry <> '' then '-' || ctry else '' end),
        country         = ctry,
        language        = case when nullif(trim(r.language), '') is not null or r.wlanguage = ''
                               then website.language_from(r.language, r.title) else r.wlanguage end,
        employment_type = case when r.employment_type ~* 'part' then 'Part-time'
                               when r.employment_type ~* 'contract|temp' then 'Contract'
                               when r.employment_type ~* 'intern' then 'Internship'
                               else 'Full-time' end,
        work_model      = case lower(replace(coalesce(r.work_model, ''), '-', '_'))
                               when 'remote' then 'Remote' when 'hybrid' then 'Hybrid' else 'On-site' end,
        status          = new_status,
        questions       = qs,
        atleable_state  = r.state,
        atleable_updated_at = r.updated_at
      where id = r.wid;
      if new_status = 'closed' and r.wstatus <> 'closed' then closed := closed + 1; else changed := changed + 1; end if;
    elsif r.atleable_state is distinct from r.state then
      update website.jobs set atleable_state = r.state where id = r.wid;
    end if;
  end loop;

  -- Deleted in Atleable: close it here (kept for records).
  with gone as (
    update website.jobs w set status = 'closed', atleable_state = 'deleted'
    where w.source = 'atleable' and w.atleable_state is distinct from 'deleted'
      and not exists (select 1 from public.jobs j where j.id::text = w.atleable_id)
    returning 1
  )
  select closed + count(*) into closed from gone;

  return jsonb_build_object('added', added, 'updated', changed, 'closed', closed);
end;
$$;

revoke execute on function website.sync_atleable_jobs() from anon, public;
grant execute on function website.sync_atleable_jobs() to authenticated, service_role;
