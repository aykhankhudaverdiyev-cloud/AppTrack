-- 017_application_country.sql
alter table public.applications
  add column if not exists country text;

alter table public.applications
  drop constraint if exists applications_country_format;
alter table public.applications
  add constraint applications_country_format
  check (country is null or country ~ '^([A-Z]{2}|OTHER)$');

update public.applications a
set country = u.country
from public.universities u
where a.university_id = u.id
  and a.country is null
  and u.country ~ '^[A-Z]{2}$';

insert into supabase_migrations.schema_migrations (version, name, statements)
values ('20261129120000', 'application_country', array['017_application_country.sql'])
on conflict (version) do nothing;
