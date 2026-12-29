-- A small made-up client portal with a few planted mistakes.
-- Try it: Developer mode → Check whole project → Open SQL files → this file.
-- Or from a terminal: npm run --silent scan -- examples/project-check.sql

create table public.staff (
  user_id uuid primary key references auth.users (id)
);
create table public.clients (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users (id),
  name text not null
);
create table public.projects (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id),
  title text not null
);
create table public.invoices (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id),
  amount integer not null,
  paid boolean not null default false
);
create table public.waitlist (
  id uuid primary key default gen_random_uuid(),
  email text not null
);

alter table public.staff enable row level security;
alter table public.clients enable row level security;
alter table public.projects enable row level security;
alter table public.invoices enable row level security;
alter table public.waitlist enable row level security;

create function public.is_staff() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.staff s where s.user_id = (select auth.uid()));
$$;
revoke all on function public.is_staff() from public, anon;
grant execute on function public.is_staff() to authenticated;

create policy "staff see their own row" on public.staff
  for select to authenticated using (user_id = (select auth.uid()));

create policy "clients see themselves; staff see all" on public.clients
  for select to authenticated using (user_id = (select auth.uid()) or (select public.is_staff()));

create policy "clients see their projects; staff see all" on public.projects
  for select to authenticated using (
    exists (select 1 from public.clients c where c.id = client_id and c.user_id = (select auth.uid()))
    or (select public.is_staff())
  );

create policy "clients see their invoices; staff see all" on public.invoices
  for select to authenticated using (
    exists (
      select 1 from public.projects p join public.clients c on c.id = p.client_id
      where p.id = project_id and c.user_id = (select auth.uid())
    )
    or (select public.is_staff())
  );

-- Planted mistake 1: meant to be staff only, but this passes for every invoice.
create policy "tidy up invoices" on public.invoices
  for delete to authenticated using (project_id is not null);

-- A sign-up form. Open on purpose, so the check asks you to confirm it.
create policy "anyone can join the waitlist" on public.waitlist
  for insert to anon with check (true);

-- Planted mistake 2: this view skips the invoice rules.
create view public.invoice_totals as
  select project_id, sum(amount) as total from public.invoices group by project_id;

-- Planted mistake 3: checks the bucket, not whose file it is.
insert into storage.buckets (id, name, public) values ('project-files', 'project-files', false);
create policy "read project files" on storage.objects
  for select to authenticated using (bucket_id = 'project-files');
