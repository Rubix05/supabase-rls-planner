from pathlib import Path
from playwright.sync_api import sync_playwright

SQL = """
create table public.notes(id uuid primary key, user_id uuid references auth.users(id), body text);
create table public.tasks(id uuid primary key, user_id uuid references auth.users(id), body text);
alter table public.tasks enable row level security;
create policy own on public.tasks for select to authenticated using (user_id = (select auth.uid()));
create view public.all_tasks as select * from public.tasks;
create policy files on storage.objects for delete to authenticated using (bucket_id = 'uploads');
create function public.purge() returns void language sql security definer as $$ delete from public.tasks $$;
"""
with sync_playwright() as pw:
 b=pw.chromium.launch()
 p=b.new_page(viewport={'width':1230,'height':990})
 p.set_default_timeout(15000)
 p.on('pageerror',lambda e:print('err',str(e)[:330],flush=True))
 requests=[]
 p.on('request',lambda r: requests.append(r.url))
 p.goto(Path('dist/supabase-rls-planner.html').resolve().as_uri())
 p.click('#modeSwitch')
 p.click('#scanOpen')
 # An empty box asks for SQL and starts nothing.
 p.click('#scanRun')
 assert 'first' in p.inner_text('#scanStatus')
 p.fill('#scanSql',SQL)
 p.click('#scanRun')
 p.locator('#scanSave').wait_for(state='visible',timeout=65000)
 status=p.inner_text('#scanStatus')
 print(status,flush=True)
 assert status.startswith('2 tables · 1 weak · 0 to review · 1 with no problems found')
 out=p.inner_text('#scanOut')
 assert 'public.notes' in out and 'Row-level security is off' in out
 assert 'does not mean the app is secure' in out
 # Functions, views and file storage have their own sections.
 assert 'elsewhere: 2 weak, 1 to review' in status
 assert 'public.all_tasks' in out and 'skips the row rules' in out
 assert 'uploads' in out and 'delete another person' in out
 assert 'public.purge()' in out and 'search path' in out
 # Two made-up accounts try to reach each other's rows.
 assert 'Accounts kept apart' in out and 'Some rows were reached' in out
 assert p.locator('#scanStaff').is_visible()
 with p.expect_download() as d:p.click('#scanSave')
 report=d.value.path().read_text()
 assert '| public.notes | Weak | Off | 0 |' in report and 'create table' not in report
 # Compare with an earlier version: the same SQL with row-level security on for notes.
 earlier=Path(__import__('tempfile').mkdtemp())/'before.sql'
 earlier.write_text(SQL+'alter table public.notes enable row level security;\n')
 p.set_input_files('#scanBeforeFile',str(earlier))
 p.locator('#scanBeforeInfo',has_text='Earlier version loaded').wait_for()
 p.click('#scanRun')
 p.locator('#scanOut',has_text='Compared with the earlier version').wait_for(timeout=130000)
 out=p.inner_text('#scanOut')
 assert 'New: public.notes: Row-level security is off' in out and 'row-level security was turned off' in out
 # Broken SQL gives a plain message, not a crash.
 p.fill('#scanSql','create table public.x(')
 p.click('#scanRun')
 p.locator('#scanStatus',has_text='Could not check this project').wait_for(timeout=65000)
 # Narrow screens keep the dialog inside the window.
 p.set_viewport_size({'width':380,'height':800})
 box=p.locator('#scanDialog').bounding_box()
 assert box['x']>=0 and box['x']+box['width']<=380
 assert all(u.startswith(('file:','blob:','data:')) for u in requests),requests
 print('OK: whole-project check',flush=True)
 b.close()
