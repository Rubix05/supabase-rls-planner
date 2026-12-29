# Supabase RLS Planner 4.9

**Plan who can view, create, edit, or delete data in your Supabase app. Test row-level security (RLS) policies offline with fictional users.**

**[Get the offline app](dist/supabase-rls-planner.html)** · [One scorecard](#one-scorecard) · [Try a one-minute example](#try-it-without-writing-code) · [Check a whole project](#check-a-whole-project) · [Check app files](#check-app-files) · [Check a live app](#check-a-live-app) · [Test your own rules](#developer-mode)

On GitHub, open the offline app link above and choose **Download raw file**. Open the downloaded HTML in a desktop browser. No account or installation required.

**Should another customer be able to see this record?** Decide in plain English. Compare your choices with a reply from Claude Code, Lovable or Cursor, or send the same plan to a developer to test against local database rules.

In Supabase, **row-level security (RLS)** lets you set rules for individual records. Developer mode runs local tests against rules you supply. Guided mode uses examples or your builder’s reply. Neither mode connects to your live database.

![The guided planner showing a client who can read their own case update and staff who can write it](docs/guided.png)

## Try it without writing code

1. Open the downloaded HTML file. If you have the release ZIP, extract it and open **dist/supabase-rls-planner.html**. File previews may disable scripts.
2. Leave **Client portal** selected. Imagine one fictional client's case update. The client can read it, other clients have no access, and an admin can post and edit updates.
3. Choose **Try the example**. Two temporary local PostgreSQL databases run the same 16 checks. All 16 answers match the revised example. An admin lost the ability to delete an update.
4. Select **Edit my plan**. Change **Other user → View** to Yes and try again. The example still keeps other clients out. The difference tells you which choice to revisit.
5. Try **Private journal** to see an admin lose viewing access or **Shared tasks** to see an admin gain deletion rights.

The owner is the person the item belongs to. Create means creating another item for that same person. A visitor is signed out. Other user and admin are separate accounts. The planner covers these four people and four actions for one item at a time.

## Compare your plan with a builder's reply

1. Select **My own app**. Give one item a general name like “invoice”. Keep personal data, credentials and client details out of the plan. Choose the permissions you want.
2. Select **Compare with my AI builder** and **Copy request**. Paste it into your project chat in Claude Code, Lovable, Cursor or another builder. The request leaves out your chosen answers. It asks the builder to use existing documentation, role settings and local test results. The page never connects to that service.
3. Paste the request ID and table into the reply box and select **Compare reply with my plan**. Keep the request identifier on the first line. The app accepts the original six lines, a Markdown table, or a tab-separated table. If you change item types or reload the page, use the new request.
4. Inspect any differences and unknowns. Use **Copy follow-up for my builder** to ask for supporting evidence. A builder can misunderstand the project. Even 16 matches cannot establish that your live app enforces the plan.

**Copy my rules** gives you plain text to share. **Save plan** downloads your choices and item name to a file you can reopen with **Open plan**. **Save summary** downloads the current results separately. Unsaved work disappears when the tab closes. A guided plan contains no database code. Share the plan file with a developer to use those same 16 choices in a local test. It contains the item label, so keep it generic.

## One scorecard

New in 4.2. One step checks a whole project folder and gives each area its own result.

**In the app:** select **Developer mode**, then **Check everything**, then **Choose project folder**.

**From a terminal:**

```sh
npm run --silent all -- path/to/your-project
npm run --silent all -- path/to/your-project --staff public.staff --site https://your-site.example --online
```

| Area | What is checked |
| --- | --- |
| Database: tables and rules | Everything in [Check a whole project](#check-a-whole-project), read from `supabase/migrations` |
| Database: functions, views and file storage | The same check's other sections |
| Secret keys | Keys in the files and, from the terminal, in earlier versions |
| Sign-in settings | `supabase/config.toml` or `supabase/config.jsonc` |
| Website safety headers | Hosting files, or the live site when you pass `--site` |
| Add-on packages | Only with `--online` |

The overall result is the worst result among the areas that were checked. An area that could not be checked says **Not checked** and why. That is not a pass. The saved report holds the scorecard, then the full report for each part, with fixes. The command exits with 1 when any area is Weak.

[A made-up project](examples/project) with planted mistakes is included to try: `npm run --silent all -- examples/project`. See the [tests](studio/scorecard.test.mjs).

## Run it on every change

New in 4.8. On GitHub, the scorecard can run by itself whenever the code changes, and fail the change if any area is Weak. Add a file such as `.github/workflows/security.yml` to your project:

```yaml
name: Security scorecard
on: [push, pull_request]
permissions:
  contents: read
jobs:
  scorecard:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: Rubix05/supabase-rls-planner@v4
        with:
          path: .
          staff: public.staff
```

The scorecard and the full report, with fixes, appear on the job's summary page. Nothing leaves GitHub's runner unless you turn on `online` or give a `site`.

| Setting | Meaning | Default |
| --- | --- | --- |
| `path` | The project folder. Database files are read from `supabase/migrations` inside it. | `.` |
| `staff` | Tables you confirm are staff lists, separated by commas. | none |
| `fail-on` | `weak` fails the job when any area is Weak. `never` only reports. | `weak` |
| `online` | `true` looks up add-on packages. Sends only package names and versions to osv.dev. | `false` |
| `site` | Address of a live site you own, to read the headers it sends. | none |

## What changed

New in 4.3. Give the planner two versions of a project and it lists every change in who can reach what. This is the check to run after an AI builder, or anyone else, has edited the database.

**In the app:** in **Check whole project**, select **Compare with an earlier version** and open the earlier SQL files, then check as usual.

**From a terminal:**

```sh
npm run --silent scan -- path/to/new/migrations --before path/to/old/migrations
```

The report starts with three lists:

- **New problems**: findings that are in the new version and were not in the old one.
- **Fixed**: findings that are gone.
- **Access that changed**: tables added or removed, row-level security turned on or off, permissions gained or lost, rules added or removed, and anything the made-up accounts can now do, or can no longer do, to each other's rows.

A change can be intended. The third list is there for a person to read and confirm. The full report for the new version follows. See the [tests](studio/changes.test.mjs).

## Check a whole project

Point the planner at every SQL file in a project and it checks each table, function, view and storage bucket for the mistakes behind most real data leaks. Tables arrived in 3.4. Functions, views, file storage and the last three table checks arrived in 3.5. The two-account test arrived in 3.6. Version 3.7 closed a list of gaps found by stress-testing these checks, described under [What 3.7 fixed](#what-37-fixed).

![The project check grading five tables, a view and a storage bucket in a made-up client portal](docs/project-check.png)

The picture shows [a made-up client portal](examples/project-check.sql) with three planted mistakes and one open sign-up form. Open that file to try it yourself.

**In the app:** select **Developer mode**, then **Check whole project**. Choose **Open SQL files** and pick every file in your project's `supabase/migrations` folder, or paste the SQL. Select **Check every table**. **Save report** downloads the result as a Markdown file.

**From a terminal:**

```sh
npm run --silent scan -- path/to/your-project/supabase/migrations
```

The project files are only read. Each item gets one of three results.

| Result | Meaning |
| --- | --- |
| **Weak** | Something lets people see or change rows they probably should not. Fix before launch. |
| **Review** | Could be fine, could be a mistake. A person needs to decide. |
| **No problems found** | These checks passed. This does not mean the app is secure. |

What it looks for in tables:

- **Row-level security turned off.** Weak when an app role has permission on the table. Review when no role has permission yet.
- **Rules that are open to everyone.** Each rule is run as a signed-out visitor and as a signed-in stranger, without a row. If the answer is yes regardless of the row, the rule is open. This catches `using (true)` and also rules that only ask "is this person signed in". An open edit or delete rule is Weak. An open read rule is Review, because some tables are meant to be public. An open add-only rule is Review too, because contact forms and waiting lists work that way.
- **Edit rules that do not check the new values.** The rule limits which rows a person can edit but lets them change a row into anything, including handing it to someone else.
- **Rules without the matching permission.** A rule exists, but the role has no table permission (grant) for that action, so the rule can never take effect.
- **Security on with no rules.** Reported as a note. The app cannot reach the table directly, which is often on purpose.

- **Rules that trust editable profile data.** A rule that reads "user metadata" can be passed by anyone, because people can edit that data themselves. Weak.
- **Sensitive-looking columns on an open table.** If a table is readable as above and has columns named like `password`, `token` or `api_key`, the report names them. Weak.
- **Self-promotion.** People can edit their own row and the table has an editable column named like `role`, `is_admin` or `credits`, with no trigger guarding it. Review.

What it looks for elsewhere:

- **Functions that skip row rules.** A function or procedure marked `security definer` runs with its owner's powers. One that returns rows and needs no input is run as a stranger after the made-up rows exist; if rows come back, that is Weak when they come from a table tied to accounts or when a visitor could run it, and Review otherwise. If signed-out visitors can run it, that is Review. If it has no fixed search path, that is Review. If only signed-in people can run it, the report lists it in one note, because the function must check who is calling. The code inside a function is not judged.
- **Functions that need input** (new in 4.4). One made-up account calls each such function with the other account's IDs: the IDs of its rows, matched to inputs by name, and its user ID. If the function then changes, deletes or returns that account's rows, it did not check who was calling. Weak. Adding a new row tied to the other account is Review, because sending someone a message works that way. A function that raises an error, or does nothing, passes. A call stopped only because other rows point at the target is tried again without that link check. Functions whose inputs cannot be made up are listed as not tried.
- **Views that skip row rules.** A view over a protected table shows every row unless it is created `with (security_invoker = true)`. Weak when an app role can read it. Views stacked on other views are followed down to the tables, and the sign-in user list counts as protected. Saved (materialized) views have no row rules at all. Review.
- **File storage.** One fictional file is placed in the owner's own folder in each bucket. A signed-out visitor and a signed-in stranger then try to view, change and delete it, and to add a file to that folder. Any write that works is Weak. A view that works is Review, because some buckets are meant to be shared. Buckets named only inside a rule are tested too, and rules that name no bucket are tested against a stand-in bucket. A public bucket is Review, because anyone with a link can open its files whatever the rules say.

### Accounts kept apart

New in 3.6. This is the test for teams, customers and staff. You do not describe your roles first.

1. The planner makes up two accounts and gives each its own row in every table. It follows the project's own links between tables, so a made-up customer gets a made-up job, and that job gets its own updates and files.
2. The first account tries to view, edit, delete and take over the second account's row in every table tied to an account, and to add a row that belongs to the second account. Writes are tried with and without naming the row. A signed-out visitor and a signed-in person with no rows anywhere try the same on every table that could be filled, including tables with no user column.
3. If the first account can reach the other's rows, the planner takes it off each table that links straight to a user, one at a time. When the access goes away, that table is a **staff-style list**: being listed there is what grants the wide access.
4. The test is then repeated with the account taken off every staff-style list. Anything it can still reach is **Weak**.

A staff-style list is reported as **Review**, with the tables its members can view, edit and delete. That is a question only you can answer: is everyone on that list really staff? To confirm, type the table name in **Staff list tables** or pass `--staff public.staff`, and it becomes a note. If any signed-in person can add themselves to the list, that is **Weak** either way.

The report also gives a control: in how many tables an ordinary account could view its own row. If that number is low, "blocked" means less, because the rules may be blocking everyone.

**Access granted by a sign-in claim** (new in 4.5). Some apps mark admins inside the sign-in token and not in a table. The planner reads which claims the rules and functions look for, such as `app_metadata.role = admin`, gives one made-up account each claim in turn, and reports what that account can then reach. A claim under `app_metadata` or a custom claim is a note, since only your server sets those: check that the right people get it. A claim under `user_metadata` is **Weak** with proof, because people can edit that data themselves.

Limits of this test. Made-up rows use simple values, so a rule that depends on a particular value, such as `is_public = true`, is tested only with the value the row happened to get. Columns are filled by type and by the allowed values named in a check; a table whose checks cannot be met is listed as not tested, with the reason. Triggers are paused while rows are made up. A column counts as "the user" when it links to `auth.users`, is a UUID named like `user_id` or `owner_id`, or is compared with `auth.uid()` or the signed-in email in one of the table's own rules. Claims are found by reading the rules and functions, so one written in an unusual way can be missed. A blocked write that failed for another reason, such as a link to other rows, is counted as blocked.

### What 3.7 fixed

Version 3.7 came from trying to fool versions 3.4 to 3.6 with tricky rules. Each of these was reported as "No problems found" before, and is now caught. Each has a [regression test](studio/hard-cases.test.mjs).

- A table with no user column whose rule passes for every row, such as `using (id is not null)`.
- Another account's hidden row being edited. The 3.6 edit test read the old value back, which needs read access, so it missed this.
- A row being created inside another account, another account's row being taken over, and your own row being handed to another account.
- Owner columns with unusual names, rows tied to an account by email, and rows tied by a list of member IDs.
- A view stacked on another view, and a view over the sign-in user list.
- A storage rule that names no bucket.
- A function that returns every row to any signed-in person.
- Procedures that skip row rules.

Two false alarms were removed. A table permission without access to its schema no longer counts as exposed. An add-only rule for visitors is Review, not Weak.

A third round in 4.6 went after the features added in 4.1 to 4.5 and fixed eight more misses, each with a [regression test](studio/stress3.test.mjs):

- A function handed a list of IDs, or an ID as text, was not exercised.
- A function that returns a single value about another account was not noticed. The planner now makes the same call with IDs that belong to nobody and compares the answers.
- A claim kept as a list of roles, or read by path, was not found.
- In **What changed**, a second problem of the same kind on one table was not listed as new, and a rule that kept its name but changed what it allows was not reported.
- The scorecard gave up entirely when the database files could not be loaded. It now marks the database areas as not checked, with the reason, and reports the rest.

More projects now load: the stand-in database knows `uuid_generate_v4()`, `moddatetime`, `citext`, `cron.schedule`, the usual Supabase roles and the common `auth.users` columns.

### Supabase's own checks, as a second opinion

New in 4.7. Supabase publishes the checks behind its Security Advisor as an open project called [Splinter](https://github.com/supabase/splinter). The planner carries a copy and runs it against the stand-in database, offline, after its own checks. Their errors count as **Weak**. Their warnings are shown as notes, because the planner's own checks already try those cases out. Performance advice is left out. Add `--no-official` to skip them.

The two sets of checks work differently. Splinter reads how the database is set up. The planner also tries things as made-up people. On the [example project](examples/project-check.sql), both flag the view that skips the row rules, and only the two-account test finds that one account can delete another's invoices.

Splinter is Copyright (c) 2024, Supabase, and is included unchanged under the PostgreSQL License. See [third-party/splinter](third-party/splinter). This project is independent and not affiliated with Supabase.

By default the check gives the `anon` and `authenticated` roles full permission on new tables, the way Supabase has set up the `public` schema, unless your SQL takes it away. Untick **Use Supabase's default table permissions**, or pass `--no-supabase-defaults`, to count only the grants your SQL contains. Newer Supabase projects may not grant these by default, so check which applies to yours.

Limits. Inputs for functions are guessed from their names and types, so a function that only acts on a particular value can pass without having been exercised. The storage test assumes the first folder in a file's path is the owner's user ID, or that the owner column is used; apps with another layout can still be tested, since the stranger owns nothing either way. Column names are matched by pattern, so expect some false alarms and misses. `create extension` lines are left out so the SQL can load. The local database stands in for Supabase's storage and realtime pieces only far enough for typical migrations to load, and SQL that needs more will stop with an error. The report includes table, rule, function and bucket names, so read it before sharing. The command exits with 0 when nothing is Weak, 1 when something is, and 2 when the SQL could not load. Add `--json` for machine-readable output and `--staff schema.table` to confirm a staff list. See the tests for the [checks](studio/scan.test.mjs) and the [two-account test](studio/accounts.test.mjs).

## Fixes you can paste

New in 4.1. Each finding now carries a fix. In the app, select **Show fix** under a finding and **Copy**. In a saved report, the fix is a block under the finding. Paste it into your AI builder, or into the Supabase SQL editor if you know it is right for your app.

- Where the answer is exact, the fix is the SQL itself: turning row-level security on, adding the missing check to an edit rule, granting a permission a rule needs, limiting edits to safe columns, taking a function away from visitors, pinning a search path, making a view keep the row rules. The [tests](studio/fixes.test.mjs) apply each of these and confirm the finding goes away.
- Where it depends on what you intend, the fix is a starting point marked "review before using", such as a replacement for an open rule that assumes each row belongs to one person.
- Where the planner found a problem by trying it, the fix names the rules on that table that cover the action, so you know where to look.
- For app files, the fix is the settings line, the header line, the update command, or the steps to replace a leaked key.

A fix changes who can reach data. Read it before you run it, and run the check again afterwards.

## Check app files

The database is one way data leaks. The other common way is a secret key left where visitors can find it. This check reads a project folder on your computer. Keys and sign-in settings arrived in 3.8. Safety headers, add-on packages and earlier versions arrived in 3.9.

**In the app:** select **Developer mode**, then **Check app files**, then **Choose project folder**. Your browser may ask you to confirm an "upload". The files only go to the page you have open, which has no server.

**From a terminal:**

```sh
npm run --silent app -- path/to/your-project
npm run --silent app -- path/to/your-project --online   # also look up add-on packages
```

**Secret keys.** A found key is never copied into the report. You get its kind, file and line.

- Kinds recognised by their shape: Supabase service role and secret keys, a database address with its password, Stripe live keys, Anthropic and OpenAI keys, AWS access keys, GitHub tokens, private keys, SendGrid and Slack tokens. A Google API key is Review, because some are meant for the browser.
- The Supabase anon and publishable keys are public by design and are ignored.
- **Weak** when the key is written into code, is inside the built website, or sits in a settings file (`.env`) that `.gitignore` does not cover.
- **Weak** when a key is stored under a name that starts with `VITE_`, `NEXT_PUBLIC_` or a similar prefix. Those prefixes copy the value into the website that visitors download. A secret-sounding name with such a prefix is flagged even with no value.
- **Note** when the key is in a settings file that git ignores. That is where it belongs.
- Placeholders such as `your-key-here` and local development addresses are skipped.

**Sign-in settings.** Read from `supabase/config.toml`, or `supabase/config.jsonc` as newer versions of the Supabase tool write it, when the project has one: short passwords, sign-up without confirming an email, anonymous sign-ins, sign-in links that can be sent to almost any address, long-lived codes and sign-ins, and whether two-step sign-in and a bot check are on. That file sets up the local copy of a project. The live project is set in the Supabase dashboard and can differ, so compare the two.

**Keys in earlier versions.** Terminal only. Deleting a key from a file does not remove it from a project's saved history. When the folder is a git project, the command reads every earlier version on your computer and reports keys that are no longer in the files, with the file and the short ID of the version. Add `--no-history` to skip this.

**Website safety headers.** Read from hosting files such as `_headers`, `vercel.json`, `netlify.toml` and `next.config.js`. Review when there is no content security policy or nothing stops other sites from framing yours. Notes for three smaller headers. This is what the files ask the host to send, so the live site can differ. With no hosting file, headers are reported as not checked.

**Add-on packages with known security holes.** Terminal only, and only when you add `--online`. This is the one place the tool uses the internet. It reads `package-lock.json`, then sends package names and versions, and nothing else, to the public [OSV database](https://osv.dev). Weak when a package your project uses directly in the live app has a hole rated high or critical. Review for everything else, including packages that come in through other packages or are used only while building. Each finding names the version to update to when one is listed. Without `--online` the report gives the package count and says the lookup was not done. The offline app never does this lookup.

Limits. Keys are found by shape, so an unusual key can be missed and a look-alike can be flagged. Dependency folders, images and files over 5 MB are skipped. Only npm's `package-lock.json` is read, not other lock files. A known hole in a package does not always mean your app can be attacked through it. The command exits with 0 when nothing is Weak, 1 when something is, and 2 when the folder could not be read. See the [tests](studio/appcheck.test.mjs).

## Check a live app

New in 4.0. Use this only on an app you own or have permission to test.

Project files show what was intended. The live app can differ: a rule edited in the dashboard, a table added by hand, a permission changed and never written down. There are two checks, and neither one probes the live app.

### Test a copy of the live database

You export the live database's **structure**: its tables, rules, functions and permissions, with no rows of data. The planner loads that copy into its stand-in database and runs every check from [Check a whole project](#check-a-whole-project), including the two-account test. The live app is read once, by you, with your own database password. The planner never connects to it.

1. Install the [Supabase CLI](https://supabase.com/docs/guides/local-development/cli/getting-started) and Docker, which the export command uses.
2. Export the structure. The command needs your database password and prints which database it is reading.

   ```sh
   supabase db dump --remote=YOUR_PROJECT_REF -f live-export.sql
   ```

   To include file storage rules, export those schemas by name:

   ```sh
   supabase db dump --remote=YOUR_PROJECT_REF --schema public,storage -f live-export.sql
   ```

3. Check the export. In the app, choose **Check whole project** and open `live-export.sql`. Or from a terminal:

   ```sh
   npm run --silent scan -- live-export.sql
   ```

The planner recognises an export by its opening lines. Add `--export` if yours is not recognised. For an export, only the permissions written in it count, because a live database lists every permission it has. Lines that only set up a session or name an owner are skipped. Lines that could not be used, such as a permission for a role the stand-in database does not have, are listed under **Left out** so you know what the result does not reflect. Any other line that fails stops the check with the reason.

This path was checked against the real thing in 4.9. A Supabase database was started on a computer with the Supabase tool, the example project was applied to it, and `supabase db dump` was run, with and without the storage schema. The planner gave the same results on those exports as on the project files. The same things were then tried by hand on that real database, and each outcome matched: one account could not see another's invoice, could delete it with a request that names no row, a signed-out visitor could read every row through the view, and a signed-in stranger could see another person's file. [That genuine export](examples/supabase-export.sql) is included.

When an export includes Supabase's built-in areas, such as `storage`, it carries their tables, functions and triggers too. The planner has its own stand-ins for those, so it skips that machinery and keeps only the rules and permissions you set there. The report says how many lines were skipped. A rule on a built-in table that cannot be loaded is listed under **Left out**.

An export holds table, column, function and rule names. It holds no rows, but treat it as private anyway and keep it out of shared folders. [A made-up export](examples/live-export.sql) is included to try, produced from the example project with `pg_dump`. See the [tests](studio/export.test.mjs).

Limits. The copy runs in a stand-in database, not on Supabase, so anything that depends on a missing extension is left out. The export reflects the moment you made it. Settings kept outside the database, such as sign-in options and which schemas the data API exposes, are not in it.

### What the live website sends

```sh
npm run --silent site -- https://your-site.example
```

This makes two ordinary page requests to the address, the same as a visitor's browser, and reads the replies. It reports the safety headers the site really sends, whether the plain `http` address moves visitors on to `https`, cookies sent without protection (by name, never by value), and whether the site announces its software version. It does not crawl, sign in, send data or try anything. Results are Review or Note, never Weak, because headers are a second line of defence. See the [tests](studio/site.test.mjs).

### What is deliberately not here

This tool does not write to a live app, test a list of sites, or look for keys on a live website. A check that asks a live app what a stranger can read was left out: the export above answers the same question without touching the app, and cannot be aimed at an app you do not control.

## Developer mode

Select **Developer mode** at the top. Load a local project or choose a table and prepare its rules. Click **Use guided plan** to preview changes for that table. Choose the current plan or open a saved **access-plan.json**. Check that the record and roles match what you intend, then click **Apply choices**. This copies only the 16 expected answers. The SQL and table settings stay intact. Run the checks separately.

The two modes keep independent copies. Edits to the guided plan take effect in developer mode only when you apply them again.

**Review a proposed Supabase permission change before merging it.** Run the same 16 expectations against two local versions of one table. A passing test suite can still contain an important access change.

![The example shows an admin losing read access, with the other 15 cases unchanged](docs/compare.png)

In the example, the team wants notes to be private even from administrators. The proposed rules meet all 16 expectations. The comparison shows exactly which permission changed. [See the review summary](docs/example-summary.md).

### First developer run

1. Open **dist/supabase-rls-planner.html** from the release ZIP in a modern desktop browser. If you have the single-file download, open it directly. A preview pane may disable scripts. No account, extensions, keys or installation required. To build from source, see **For developers** below.
2. Click **Developer mode**. Leave **Compare · Owner-only notes** selected. Click **Compare 16 permissions**. The example should show one removal and 15 unchanged. Expand any result to see its query and sample values.
3. Click **GitHub summary** to download a Markdown table for a code review. This includes table names and outcomes. It omits SQL, IDs, sample values and raw errors. Review it before sharing. **Save report** provides a private HTML report including query details and values.
4. Try **Walkthrough · One mismatch** for a single version with an intentional disagreement between plan and policy. Before changing a cell, decide whether the expectation or the rule needs to change. A green result only means they agree.

## Compare your own versions

Choose **My own table** and load the proposed setup. Use **+ Before SQL** to add the original. Both versions need a complete, trusted local setup with the same table and column mapping. A change fragment by itself is insufficient. Use **Open SQL files** to select several files at once. The app joins them in filename order, such as `01_schema.sql` then `02_rules.sql`. Confirm the displayed order and review the text. Unsupported SQL stops the run. Each combined setup can contain up to 250,000 characters.

The comparison applies the same matrix to each version in a fresh database. The match count evaluates the proposed version. An observed access gain or removal can be intentional. A database error in either version makes that comparison inconclusive.

Use **Save project** to keep your setups, plan and latest outcomes together. **Open project** can also read single-version projects from 2.0. **History** retains up to eight completed setups in this tab. Restoring one replaces unsaved edits and does not execute its SQL. Clearing history or reloading empties that list. Keep project files private if they contain your SQL. No automatic uploads or browser storage are required.

For a single version, use **Before SQL → Remove comparison**. The results then compare with the previous completed run for the same table and sample fields. Keyboard shortcuts are Ctrl or ⌘ + Enter to run and Ctrl or ⌘ + S to save.

## Using a project you own

Choose **My own table**. Review the starter SQL and replace it with a small, trusted, self-contained SQL fixture from your local project. A fixture is the minimum setup needed to reproduce a rule with fictional records. The supplied [tasks example](examples/tasks.sql) demonstrates a separate schema and one required extra field.

- Include the table definition, explicit grants, row-level security (RLS) and policies, and any supporting tables or functions needed by those policies. Keep the target table empty. Leave out customer data, credentials, transaction commands and hosted-service configuration.
- Map the lowercase schema and table name, a UUID primary key, a UUID owner column and one editable text field. The field must accept the values `Sample` and `Revised`. A UUID is a unique identifier such as the IDs below.
- Enter other required values as a flat JSON object, such as `{"category":"home"}`. Both inserted rows use the same extra fields. For foreign keys, create matching fictional parent rows in setup SQL. If you need an entire Supabase stack or complex custom claims, use that project's own integration tests.
- Set the intended permissions separately. All actions target one owner's data. **Create** means adding a second row assigned to that same owner, including when a different actor is making the request.
- Use **Preview tests** to inspect the 16 main SQL checks (follow-up attempts appear in the results when they matter), save just the plan or open a separate plan. Loading a plan keeps the current setup SQL. Use **Setup SQL** or **After SQL** to import or save SQL separately.

| Actor | Database role | Simulated identity |
| --- | --- | --- |
| Guest | anon | No user ID |
| Owner | authenticated | 10000000-0000-4000-8000-000000000001 |
| Other member | authenticated | 10000000-0000-4000-8000-000000000002 |
| Admin | authenticated | 10000000-0000-4000-8000-000000000003 |

The studio supplies three fictional `auth.users` rows with `id`, `email` and `raw_app_meta_data`. This minimal fixture supports foreign keys to the user ID. It supplies `auth.email()`, `auth.uid()`, `auth.role()` and `auth.jwt()`. Signed-in users have `app_metadata.role` set to `member` or `admin`. Admin is a regular signed-in user with an extra claim. No service credentials are used. The existing and new fictional row IDs end in 010 and 011, respectively, with the same prefix as the user IDs.

## Reading a result

**Match** means the observed operation matches the plan. **Mismatch** shows the observed access and expected access separately. **Error** means the test could not establish an answer. Setup failures stop the run. A blocked operation may change zero rows or raise a permission error (SQLSTATE 42501). This describes the effective outcome, without proving which database rule caused it. Errors inside SQL helpers can affect the result. Include expected successes as well as expected denials.

Since 3.4, a block caused by a missing table permission (grant) says so. The detail reads **No table permission (42501)** and the explanation names the role and the missing permission. If a rule exists for that action, the explanation adds that the rule cannot take effect without the permission. Before 3.4 this looked the same as a rule doing its job.

Each attempt runs in its own transaction under the selected role. The runner checks that row security is active and reads back the target after normal writes, then rolls back. This is a focused example for a single table and synthetic identities. It cannot certify a production application, verify real authentication or tokens, test signed URLs, check every field or model arbitrary membership logic. Do not run untrusted project files or SQL. The browser app has no server connection. The optional CLI also executes SQL locally.

### Writes that do not name a row

PostgreSQL applies read rules as well as write rules when an edit or delete names a row. Version 3.2 only tried writes that named a row, so an update or delete policy of `using (true)` could look blocked when the read policy was the only thing in the way.

Since 3.3, an edit or delete that looks blocked is tried again without naming a row. A blocked edit by another signed-in person is also tried while taking ownership of the row. If any attempt works, the result is **Allow**, with a note saying how. A trigger that refuses the ownership change counts as a block.

What this means for a live app depends on how it is reached. Supabase's Data API normally refuses updates and deletes that have no filter. Database functions, direct connections and self-hosted setups may behave differently. Treat the result as a write rule that is broader than your plan, and fix the rule instead of relying on another layer. See the [regression tests](studio/broad-writes.test.mjs).

## For developers

The release ZIP includes the prebuilt file. From a source checkout, use Node.js 22 or newer (tested with 24) and run the following commands from this directory.

```sh
npm ci --ignore-scripts
npm run build
npm run check
npm run check -- examples/tasks.json examples/tasks.sql
npm run --silent review
npm run --silent scan -- examples/project-check.sql   # exits with 1: the example has planted mistakes
npm run --silent all -- examples/project   # exits with 1: the example has planted mistakes
npm run --silent app -- . --online   # uses the network: looks up package names and versions
npm run --silent scan -- examples/live-export.sql   # exits with 1: a made-up live export with planted mistakes
npm run --silent site -- https://example.com   # uses the network: two page requests
npm run test:studio
npm test
npm run test:harness
```

The first command downloads pinned dependencies. The build produces `dist/supabase-rls-planner.html`. To repeat a saved browser project from the terminal, put the JSON file alongside this README and run `npm run check -- policy-project.json`. A mismatch or setup error exits with a nonzero status. To test revised rules while keeping your original expectations, supply an overriding SQL file as the second argument.

### Automated review

The [plans folder](plans) contains two complete examples. Put each trusted, fictional project you want checked in this folder with a descriptive filename, such as `orders.json`. This is a batch of independent table simulations. It does not load your repository’s current migrations by itself. Keep each setup in sync with the changes being reviewed, or pass the current SQL directly as shown below. Never commit secrets or customer records.

```sh
# Compare two complete setups. A filename or a directory of ordered .sql files works.
npm run --silent check -- examples/review.json examples/review.sql --before examples/notes.sql --format markdown

# Save one JSON result or JUnit XML file for a test dashboard.
npm run --silent check -- plans/owner-only.json --format json > result.json
npm run --silent check -- plans/owner-only.json --format junit > result.xml

# Run all full projects in a folder and save a review summary.
npm run --silent review -- plans > review.md
```

The command exits with 0 for a match, 1 for a mismatch or inconclusive check and 2 for a setup error. The batch command skips no failed projects and allows 60 seconds per project. Use the full project JSON for batch runs. Plan-only JSON requires a separate SQL file. Single-project text output can include setup error details.

The [workflow](.github/workflows/policies.yml) runs on pushes and pull requests. It runs the saved projects and writes the Markdown review to the Actions job summary. It checks the studio, builds the offline app, and runs the original [49-check workspace example](WORKSPACE-EXAMPLE.md) in both PGlite and PostgreSQL 16. That separate example covers membership removal, rejoining, files and team boundaries. Its five harness tests exercise failure handling. For the optional browser integration test, see [browser testing](browser-tests/README.md).

MIT license for the project source. The built HTML includes the applicable PGlite and PostgreSQL notices under **About & licenses**. Independent project, unaffiliated with Supabase.
