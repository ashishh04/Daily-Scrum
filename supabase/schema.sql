-- Daily Scrum Tracker: database setup.
-- Supabase dashboard > SQL Editor > New query > paste this file > Run. Safe to run again.

-- Every record lives in one table, keyed the same way as the tracker's documents:
--   items/<YYYY-MM-DD-NN>   one action point
--   meetings/<YYYY-MM-DD>   that day's minutes
--   config/team             the team roster
create table if not exists public.docs (
  collection text        not null,
  id         text        not null,
  data       jsonb       not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (collection, id)
);

create index if not exists docs_item_date on public.docs ((data->>'date')) where collection = 'items';

-- updated_at always comes from the database clock.
create or replace function public.docs_touch() returns trigger
language plpgsql set search_path = public as $$
begin
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists docs_touch on public.docs;
create trigger docs_touch before insert or update on public.docs
for each row execute function public.docs_touch();

-- Anyone with the link can read. Nobody can write with the public (publishable/anon) key:
-- every change goes through the site's /api/write route, which holds the secret key.
alter table public.docs enable row level security;
drop policy if exists "Anyone can read the tracker" on public.docs;
create policy "Anyone can read the tracker" on public.docs for select to anon, authenticated using (true);
grant usage on schema public to anon, authenticated;
grant select on public.docs to anon, authenticated;
revoke insert, update, delete, truncate on public.docs from anon, authenticated;
grant all on public.docs to service_role;

-- Merges a partial update into one record in a single step (used for item updates).
create or replace function public.merge_doc(p_collection text, p_id text, p_patch jsonb)
returns boolean language plpgsql set search_path = public as $$
begin
  update public.docs set data = data || p_patch where collection = p_collection and id = p_id;
  return found;
end $$;
revoke all on function public.merge_doc(text, text, jsonb) from public, anon, authenticated;
grant execute on function public.merge_doc(text, text, jsonb) to service_role;

-- Live updates: send every change in this table to open pages.
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'docs'
  ) then
    alter publication supabase_realtime add table public.docs;
  end if;
end $$;

-- Spreadsheet-style views for browsing the data in the Table Editor (read-only).
create or replace view public.tracker with (security_invoker = true) as
select data->>'date' as date, (data->>'seq')::int as seq, data->>'owner' as owner,
       data->>'product' as product, data->>'task' as task, data->>'timeline' as timeline,
       data->>'status' as status, data->>'remarks' as remarks, data->>'updatedBy' as updated_by,
       updated_at, id
from public.docs
where collection = 'items'
order by data->>'date' desc, (data->>'seq')::int;

create or replace view public.minutes with (security_invoker = true) as
select id as date, data->'mom'->>'summary' as summary, data->'mom'->'decisions' as decisions,
       data->'mom'->'risks' as risks, data->>'postedBy' as posted_by, updated_at
from public.docs
where collection = 'meetings'
order by id desc;

grant select on public.tracker, public.minutes to anon, authenticated;
