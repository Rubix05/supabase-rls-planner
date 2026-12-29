from pathlib import Path
from playwright.sync_api import sync_playwright

with sync_playwright() as pw:
 b=pw.chromium.launch()
 p=b.new_page(viewport={'width':1230,'height':990})
 p.set_default_timeout(15000)
 p.on('pageerror',lambda e:print('err',str(e)[:330],flush=True))
 requests=[]
 p.on('request',lambda r: requests.append(r.url))
 p.goto(Path('dist/supabase-rls-planner.html').resolve().as_uri())
 p.click('#modeSwitch')
 p.click('#allOpen')
 p.set_input_files('#allFolder',str(Path('examples/project').resolve()))
 p.locator('#allSave').wait_for(state='visible',timeout=70000)
 status=p.inner_text('#allStatus')
 print(status,flush=True)
 assert status.startswith('Overall: Weak · 1 of 6 areas not checked')
 out=p.inner_text('#allOut')
 for area in ['Database: tables and rules','Secret keys','Sign-in settings','Website safety headers','Add-on packages']:
  assert area in out, area
 assert 'Not checked' in out and 'public.invoices' in out
 # A fix opens under its finding.
 p.locator('#allOut details.fix summary').first.click()
 assert p.locator('#allOut details.fix pre').first.is_visible()
 with p.expect_download() as d:p.click('#allSave')
 report=d.value.path().read_text()
 assert 'Overall: Weak' in report and '## Secret keys' in report and 'Fix:' in report
 p.set_viewport_size({'width':380,'height':800})
 box=p.locator('#allDialog').bounding_box()
 assert box['x']>=0 and box['x']+box['width']<=380
 assert all(u.startswith(('file:','blob:','data:')) for u in requests),requests
 print('OK: check everything',flush=True)
 b.close()
