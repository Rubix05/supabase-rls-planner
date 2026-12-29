-- This file operates on the example schema in fixture.sql only.
grant usage on schema demo, storage, auth to anon, authenticated;
grant select on demo.members, demo.notes, demo.boards, storage.objects to anon, authenticated;
grant insert, delete, update(body) on demo.notes to authenticated;
grant update(headline) on demo.boards to authenticated;
grant insert, delete on storage.objects to authenticated;

alter table demo.members enable row level security;
alter table demo.notes enable row level security;
alter table demo.boards enable row level security;
alter table storage.objects enable row level security;

-- Membership changes are reserved for the fixture owner.
create policy own_memberships on demo.members for select to authenticated
  using (person = (select auth.uid()));

-- The membership lookup sees only the current person's rows.
create function demo.has_access(team text, admin_required boolean default false)
returns boolean language sql stable security invoker
set search_path = '' as $$
  select exists (
    select 1 from demo.members m
    where m.workspace = team and m.person = (select auth.uid())
      and (not admin_required or m.is_admin)
  )
$$;

-- FOR ALL reuses the USING condition as WITH CHECK for new rows.
create policy personal_notes on demo.notes for all to authenticated
  using (author = (select auth.uid()) and demo.has_access(workspace));

create policy board_read on demo.boards for select to authenticated
  using (demo.has_access(workspace));
create policy board_edit on demo.boards for update to authenticated
  using (demo.has_access(workspace, true))
  with check (demo.has_access(workspace, true));

-- File names in this example follow <workspace>/<filename>.
create policy personal_files on storage.objects for all to authenticated
  using (bucket_id = 'private'
    and owner_id = (select auth.uid())::text
    and name ~ '^[a-z]+/[^/]+$'
    and demo.has_access(split_part(name, '/', 1)));
