-- Disposable database only. The runner wraps this entire fixture in a transaction.
create role anon nologin;
create role authenticated nologin;
create schema auth;
create schema demo;
create schema storage;

-- Simulate a request identity. Only the test runner supplies this setting.
-- A real Supabase project provides its own auth.uid() and Storage schema.
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;

create table demo.members (
  workspace text not null,
  person uuid not null,
  is_admin boolean not null default false,
  primary key (workspace, person)
);
create table demo.notes (
  id text primary key,
  workspace text not null,
  author uuid not null,
  body text not null
);
create table demo.boards (
  workspace text primary key,
  headline text not null
);
-- Minimal stand-in for file metadata. No blobs, network or signed links.
create table storage.objects (
  bucket_id text not null,
  name text not null,
  owner_id text not null,
  primary key (bucket_id, name)
);

-- Mina is a member in Blue and admin in Gold. Leo administers Blue.
-- Noor is a member in Blue and will be removed during the final scenario.
insert into demo.members values
('blue','00000000-0000-4000-8000-000000000001',false),
('gold','00000000-0000-4000-8000-000000000001',true),
('blue','00000000-0000-4000-8000-000000000002',true),
('blue','00000000-0000-4000-8000-000000000003',false);
insert into demo.notes values
('n1','blue','00000000-0000-4000-8000-000000000001','Outline'),
('n2','gold','00000000-0000-4000-8000-000000000001','Sketch'),
('n3','blue','00000000-0000-4000-8000-000000000002','Draft'),
('n4','blue','00000000-0000-4000-8000-000000000003','Review');
insert into demo.boards values ('blue','Blue news'), ('gold','Gold news');
insert into storage.objects values
('private','blue/outline.txt','00000000-0000-4000-8000-000000000001'),
('private','gold/sketch.txt','00000000-0000-4000-8000-000000000001'),
('private','blue/draft.txt','00000000-0000-4000-8000-000000000002'),
('private','blue/review.txt','00000000-0000-4000-8000-000000000003'),
('archive','blue/old.txt','00000000-0000-4000-8000-000000000001');
