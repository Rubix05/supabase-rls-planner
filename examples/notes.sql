-- Fictional, self-contained table. The studio provides auth.uid(), auth.jwt(),
-- anon and authenticated. Do not include real data or credentials.
create table public.notes (
  id uuid primary key,
  user_id uuid not null,
  body text not null
);

grant select on public.notes to anon;
grant select, insert, delete, update(body) on public.notes to authenticated;
alter table public.notes enable row level security;

create policy owner_access on public.notes
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- An administrator may read other people's notes, but may only edit their own.
create policy admin_review on public.notes
  for select to authenticated
  using ((select auth.jwt()) -> 'app_metadata' ->> 'role' = 'admin');
