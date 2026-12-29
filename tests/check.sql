-- Run as the selected non-owner. The fixture supplies every query and identity.
create schema checks;
grant usage on schema checks to anon, authenticated;

create function checks.expect(label text, statement text, expected text[])
returns text language plpgsql security invoker as $$
declare
  actual text[] := '{}';
  item text;
begin
  if current_user not in ('anon','authenticated') or exists (
    select from pg_roles where rolname = current_user and (rolsuper or rolbypassrls)
  ) then
    raise exception 'Unsafe test role: %', current_user;
  end if;
  if not (row_security_active('demo.notes') and row_security_active('demo.boards')
    and row_security_active('demo.members') and row_security_active('storage.objects')) then
    raise exception 'Row security is inactive for %', current_user;
  end if;
  begin
    -- Every statement returns one column. Compare the entire ordered result.
    for item in execute statement loop
      actual := array_append(actual, item);
    end loop;
  exception when insufficient_privilege then
    -- NULL means a permission error is required. Empty arrays mean zero rows.
    if expected is null then return label; end if;
    raise exception '%: unexpected denial (%)', label, sqlerrm;
  end;
  if actual is distinct from expected then
    raise exception '%: expected %, received %', label, coalesce(expected::text,'permission denial'), actual;
  end if;
  return label;
end
$$;
