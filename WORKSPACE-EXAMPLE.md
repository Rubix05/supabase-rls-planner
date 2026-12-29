# Supabase Policy Tests

**Does a former member still have access to their private notes?** This example makes that question repeatable. A fictional user edits a note, loses membership, then rejoins. The same note and file are still in the database throughout. Only the user's access changes.

Run 49 checks across eight scenarios. Open the interactive report to filter by person and see the exact SQL behind each result. All examples use synthetic data in a disposable database.

## Run locally

Use [Node.js](https://nodejs.org/) 22 or newer. Node 24 is the tested version. No Supabase account, keys, Docker setup or running database required.

On a Mac, unzip the project. Open Terminal, type `cd ` with a space, drag the project folder into Terminal, then press Return. Run these commands in order.

```sh
npm ci --ignore-scripts
npm test
npm run test:harness
```

The first command downloads the pinned database package. The other two run offline. Look for **49/49 passed** and **5 harness checks**. Open `reports/index.html` in your browser. On macOS you can use `open reports/index.html`.

Select **Noor**, then **Expand all**. Compare the rows before removal, after removal and after restoration. A denial can return zero rows or raise a permission error. The tests distinguish those outcomes.

## What the rules mean

Row-level security (RLS) lets PostgreSQL decide which records a person can see or change. Regular SQL privileges decide which operations and columns the role may use. The example tests both layers together.

| Scenario | Checks | Expected behavior |
| --- | ---: | --- |
| Signed out | 5 | No workspace data or note creation |
| Private notes | 9 | Owners manage their own notes within active workspaces |
| File metadata | 7 | Owner, private bucket and workspace folder must agree |
| Scoped admin rights | 5 | Mina edits Gold's board and only reads Blue's |
| Workspace boundaries | 7 | Leo administers Blue but gets no access to Gold or other members' private records |
| Before removal | 4 | Noor sees the shared board and manages a private note |
| After removal | 8 | Noor loses access even though the same user ID is still present |
| Membership restored | 4 | The old records return with no additional privileges |

## How it works

1. [The fixture](sql/fixture.sql) creates the two teams, three people, notes, boards and file metadata. A small stand-in for `auth.uid()` reads a fictional request identity.
2. [Policies](sql/policies.sql) set privileges and define database rules. Membership is checked against current database rows for each request.
3. [The scenarios](tests/cases.mjs) supply expected results. The runner changes to the ordinary `anon` or `authenticated` role, using the database owner only to set up fixtures and change membership.
4. [The assertion function](tests/check.sql) verifies that row security is active, checks exact ordered results and accepts only SQLSTATE `42501` for an expected denial. Any other error stops the run. A passing run rolls back the transaction and writes a standalone [HTML report](tests/report.mjs).
5. [Harness tests](tests/self-test.mjs) verify that a wrong expectation, owner execution, mismatched denials and an unrelated SQL error all fail. The [GitHub workflow](.github/workflows/policies.yml) also runs the generated SQL in a fresh PostgreSQL 16 service.

## Add a test

Edit an existing actor's list in `tests/cases.mjs`. For example, under **Scoped admin rights**, add this row before the closing bracket. Mina belongs to Blue and Gold, but only administers Gold.

```js
['Only Gold has an admin membership',
 'select workspace from demo.members where is_admin order by workspace',
 ['gold']],
```

Use one result column, sort multiple rows and compare text values. Use `[]` for zero returned rows or `null` for an explicit permission denial. For a write, include `returning` so the test can verify which rows changed. Scenarios run in order and share state. Avoid reusing new IDs.

Run `npm test` again. For a quick check of the failure message, change the new expectation to `['blue']` and rerun. Restore `['gold']` when finished. The runner exits with a nonzero status on failure.

## Limits

- This is a local teaching and regression fixture. It never connects to your application. Passing says nothing about a deployed project's configuration.
- PostgreSQL enforces actual SQL policies. The identity, roles and `storage.objects` table are simulations. The suite does not sign in users, validate tokens, transfer files, revoke signed URLs or exercise Supabase APIs.
- In this example, rejoining restores access to earlier private items. An application that requires permanent separation should define a different membership lifecycle and corresponding expectations.
- The fixture defines roles and schemas. Never install these examples into an existing Supabase or production database. The optional `node tests/run.mjs --sql` command prints the complete script for a fresh, isolated PostgreSQL database only.
- Keep real credentials, personal records and private application code out of examples and issue reports.

See the Supabase guides on [row-level security](https://supabase.com/docs/guides/database/postgres/row-level-security) and [Storage access control](https://supabase.com/docs/guides/storage/security/access-control). This is an independent example.
