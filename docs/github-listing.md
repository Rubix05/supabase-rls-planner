# Suggested GitHub listing

## Repository name

`supabase-rls-planner`

## About

Plan who can view, create, edit, or delete data in your Supabase app. Test row-level security (RLS) policies offline with fictional users.

## Topics

`supabase` `rls` `row-level-security` `postgresql` `permissions` `policy-testing` `pglite` `lovable` `cursor` `claude-code`

## Short introduction

Can one customer see another customer’s records? Supabase RLS Planner helps you decide who should have access and try those rules offline. Compare your plan with a reply from Claude Code, Lovable or Cursor, or test your own local policies with fictional users. Your live database stays disconnected.

## Suggested first demo

Show the **Client portal** example. The team wants its staff to be able to post and edit client updates. Deleting them should be off limits. The revised rules match all 16 expectations and the comparison shows that an admin lost deletion access. Change **Other user → View** to Yes and rerun. The plan now differs from the example by exactly one permission.

## Suggested feedback question

Which type of user or access rule from your own app could you not describe with these four roles? Please use made-up examples and leave out private data.
