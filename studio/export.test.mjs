// Level 4, part A: an export of a live database's structure is loaded into the stand-in
// database and checked like any project. The live app itself is never contacted.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { scanProject, scanMarkdown } from './scan.mjs';
import { splitSql } from './sqlsplit.mjs';

async function scan(sql, options) {
  const db = new PGlite();
  try {
    return await scanProject(db, sql, options);
  } finally {
    await db.close();
  }
}
const read = (name) => readFileSync(new URL('../examples/' + name, import.meta.url), 'utf8');
const grades = (r) => Object.fromEntries(r.tables.map((t) => [t.name, t.grade]));
const ids = (r, name) => r.tables.find((t) => t.name === name).findings.map((f) => f.id);

test('Statements are split without breaking function bodies, quotes or comments', () => {
  const parts = splitSql(
    `create table a(x text default 'a;b'); -- note; here\n/* block; comment */ create function f() returns int language sql as $$ select 1; select 2; $$;\n` +
      `create function g() returns text language sql as $body$ select ';' $body$; select "odd;name" from t; select E'it\\'s; fine';\n\\restrict abc\nselect 1`,
  );
  assert.equal(parts.length, 6);
  assert.match(parts[1], /select 1; select 2;/);
  assert.match(parts[4], /it\\'s; fine/);
  assert.equal(parts[5].trim(), 'select 1');
});
test('A genuine export gives the same results as the project files it came from', async () => {
  const [live, files] = [await scan(read('live-export.sql')), await scan(read('project-check.sql'))];
  assert.equal(live.source, 'export');
  assert.equal(live.supabaseDefaults, false);
  assert.deepEqual(grades(live), grades(files));
  assert.deepEqual(ids(live, 'public.invoices'), ['cross_account']);
  assert.deepEqual(ids(live, 'public.staff'), ['wide_access']);
  assert.deepEqual(live.views.map((v) => v.name + ':' + v.grade), ['public.invoice_totals:Weak']);
  assert.match(scanMarkdown(live), /export of a live database/);
});
test('An export without the storage schema says storage was not included', async () => {
  const r = await scan(read('live-export.sql'));
  assert.equal(r.storage.length, 0);
  assert.match(scanMarkdown(r), /no file storage rules/i);
});
test('An export that includes storage has its storage rules tested', async () => {
  const r = await scan(read('live-export-with-storage.sql'));
  assert.deepEqual(r.storage.map((b) => b.name + ':' + b.grade), ['project-files:Review']);
});
const extras = `CREATE EXTENSION IF NOT EXISTS "pg_graphql" WITH SCHEMA "graphql";
COMMENT ON SCHEMA "public" IS 'standard public schema';
ALTER PUBLICATION "supabase_realtime" OWNER TO "postgres";
GRANT USAGE ON SCHEMA "public" TO "reporting_role";
CREATE TABLE IF NOT EXISTS "public"."extra" ("id" uuid NOT NULL);
ALTER TABLE "public"."extra" OWNER TO "postgres";
GRANT SELECT ON TABLE "public"."extra" TO "reporting_role";
GRANT ALL ON TABLE "public"."extra" TO "anon";
RESET ALL;
`;
test('Harmless lines a live export carries are tolerated, and what was left out is listed', async () => {
  const r = await scan(read('live-export.sql') + extras);
  assert.deepEqual(ids(r, 'public.extra'), ['rls_off']);
  assert.equal(r.tables.find((t) => t.name === 'public.extra').findings[0].level, 'high');
  assert.equal(r.leftOut.filter((x) => /reporting_role/.test(x)).length, 2);
  assert.match(scanMarkdown(r), /reporting_role/);
});
test('In an export, only the permissions written in it count', async () => {
  // Placed first, the way an export lists tables before any default permissions.
  const r = await scan('CREATE TABLE public.quiet (id uuid NOT NULL);\n' + read('live-export.sql'));
  assert.equal(r.tables.find((t) => t.name === 'public.quiet').findings[0].level, 'medium');
});
test('A line that matters still stops the check, without echoing the whole statement', async () => {
  await assert.rejects(
    scan(read('live-export.sql') + 'CREATE TABLE public.broken (id uuid, shape nonexistent_type);\n'),
    (e) => /CREATE TABLE public\.broken/.test(e.message) && /nonexistent_type/.test(e.message) && e.message.length < 400,
  );
});
test('Project files still load the same way after the change', async () => {
  const r = await scan(read('project-check.sql'));
  assert.equal(r.source, 'files');
  assert.equal(r.supabaseDefaults, true);
});
test('A long file full of comment lines is split quickly', () => {
  const big = Array.from({ length: 4000 }, (_, i) => `-- note ${i}; with a semicolon\ncreate table t${i}(id int); /* trailing; */`).join('\n') + '\n-- only comments at the end\n';
  const started = Date.now();
  assert.equal(splitSql(big).length, 4000);
  assert.ok(Date.now() - started < 2000);
});

// A real Supabase database was started locally, the example applied, and "supabase db dump" run.
test('A genuine Supabase export gives the same results as the project files', async () => {
  const [live, files] = [await scan(read('supabase-export.sql')), await scan(read('project-check.sql'))];
  assert.equal(live.source, 'export');
  assert.deepEqual(grades(live), grades(files));
  assert.deepEqual(live.views.map((v) => v.name + ':' + v.grade), ['public.invoice_totals:Weak']);
  assert.deepEqual(live.leftOut, []);
});
// Lines of the kind a Supabase export carries when the storage schema is included.
const storageLines = `
CREATE TYPE "storage"."buckettype" AS ENUM ('STANDARD', 'ANALYTICS');
CREATE TABLE IF NOT EXISTS "storage"."buckets" ("id" "text" NOT NULL, "name" "text" NOT NULL, "lifecycle_configuration" "jsonb");
CREATE OR REPLACE FUNCTION "storage"."protect_bucket_control_columns"() RETURNS "trigger" LANGUAGE "plpgsql" AS $$ begin if new.lifecycle_configuration is not null then raise exception 'no'; end if; return new; end $$;
CREATE OR REPLACE TRIGGER "protect_buckets" BEFORE INSERT OR UPDATE ON "storage"."buckets" FOR EACH ROW EXECUTE FUNCTION "storage"."protect_bucket_control_columns"();
CREATE INDEX "idx_objects_bucket" ON "storage"."objects" USING "btree" ("bucket_id");
ALTER TABLE "storage"."objects" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "read project files" ON "storage"."objects" FOR SELECT TO "authenticated" USING (("bucket_id" = 'project-files'::"text"));
CREATE POLICY "by token" ON "storage"."objects" FOR DELETE TO "authenticated" USING ((("bucket_id" = 'project-files'::"text") AND ("path_tokens"[1] = ("auth"."uid"())::"text")));
GRANT ALL ON TABLE "storage"."objects" TO "authenticated";
`;
test('Storage lines in a Supabase export: rules are kept, the built-in machinery is skipped', async () => {
  const r = await scan(read('supabase-export.sql') + storageLines);
  assert.deepEqual(r.storage.map((b) => b.name + ':' + b.findings.map((f) => f.id).join(',')), ['project-files:storage_open_read']);
  assert.equal(r.checked.storageRules, 2);
  assert.ok(r.skippedBuiltIn >= 5);
  assert.match(scanMarkdown(r), /built-in areas/);
});
