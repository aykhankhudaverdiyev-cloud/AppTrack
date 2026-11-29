-- 018_application_delete_policy.sql
drop policy if exists "Users can delete own applications" on public.applications;
create policy "Users can delete own applications" on public.applications
  for delete to authenticated
  using (auth.uid() = student_id);

drop policy if exists "Admin can delete applications" on public.applications;
create policy "Admin can delete applications" on public.applications
  for delete to authenticated
  using (is_admin());

insert into supabase_migrations.schema_migrations (version, name, statements)
values ('20261129130000', 'application_delete_policy', array['018_application_delete_policy.sql'])
on conflict (version) do nothing;
