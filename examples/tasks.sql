-- A second project with different names, permissions and a required field.
create schema workshop;
grant usage on schema workshop to anon, authenticated;
create table workshop.tasks (
  task_id uuid primary key,
  creator uuid not null,
  title text not null,
  category text not null check (category in ('home', 'work'))
);
alter table workshop.tasks enable row level security;
grant select on workshop.tasks to anon, authenticated;
grant insert, update(title), delete on workshop.tasks to authenticated;

create policy shared_read on workshop.tasks for select
  to authenticated using (true);
create policy creator_writes on workshop.tasks for all to authenticated
  using (creator = auth.uid()) with check (creator = auth.uid());
create policy admin_delete on workshop.tasks for delete to authenticated
  using (auth.jwt() -> 'app_metadata' ->> 'role' = 'admin');
