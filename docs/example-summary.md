# Local access review

2 projects

## Supabase RLS Planner · public.notes

16 of 16 expectations matched the proposed rules.

**Access changes** · 0 gained · 1 removed · 15 unchanged · 0 inconclusive

| Person | Action | Expected | Before | Observed | Change | Result |
|---|---|---|---|---|---|---|
| Guest | Read | Block | Block | Block | Unchanged | pass |
| Guest | Create | Block | Block | Block | Unchanged | pass |
| Guest | Edit | Block | Block | Block | Unchanged | pass |
| Guest | Delete | Block | Block | Block | Unchanged | pass |
| Owner | Read | Allow | Allow | Allow | Unchanged | pass |
| Owner | Create | Allow | Allow | Allow | Unchanged | pass |
| Owner | Edit | Allow | Allow | Allow | Unchanged | pass |
| Owner | Delete | Allow | Allow | Allow | Unchanged | pass |
| Other member | Read | Block | Block | Block | Unchanged | pass |
| Other member | Create | Block | Block | Block | Unchanged | pass |
| Other member | Edit | Block | Block | Block | Unchanged | pass |
| Other member | Delete | Block | Block | Block | Unchanged | pass |
| Admin | Read | Block | Allow | Block | Access removed | pass |
| Admin | Create | Block | Block | Block | Unchanged | pass |
| Admin | Edit | Block | Block | Block | Unchanged | pass |
| Admin | Delete | Block | Block | Block | Unchanged | pass |

Local PostgreSQL simulation using fictional identities. Covers the specified examples only.

## Supabase RLS Planner · workshop.tasks

16 of 16 expectations matched the proposed rules.

| Person | Action | Expected | Before | Observed | Change | Result |
|---|---|---|---|---|---|---|
| Guest | Read | Block | — | Block | — | pass |
| Guest | Create | Block | — | Block | — | pass |
| Guest | Edit | Block | — | Block | — | pass |
| Guest | Delete | Block | — | Block | — | pass |
| Owner | Read | Allow | — | Allow | — | pass |
| Owner | Create | Allow | — | Allow | — | pass |
| Owner | Edit | Allow | — | Allow | — | pass |
| Owner | Delete | Allow | — | Allow | — | pass |
| Other member | Read | Allow | — | Allow | — | pass |
| Other member | Create | Block | — | Block | — | pass |
| Other member | Edit | Block | — | Block | — | pass |
| Other member | Delete | Block | — | Block | — | pass |
| Admin | Read | Allow | — | Allow | — | pass |
| Admin | Create | Block | — | Block | — | pass |
| Admin | Edit | Block | — | Block | — | pass |
| Admin | Delete | Allow | — | Allow | — | pass |

Local PostgreSQL simulation using fictional identities. Covers the specified examples only.

