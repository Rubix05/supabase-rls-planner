from pathlib import Path
import json
from playwright.sync_api import sync_playwright

with sync_playwright() as pw:
 b=pw.chromium.launch()
 p=b.new_page(viewport={'width':1230,'height':990})
 p.set_default_timeout(15000)
 p.on('console',lambda m: print('console',m.text[:330],flush=True))
 p.on('pageerror',lambda e:print('err',str(e)[:330],flush=True))
 requests=[]
 p.on('request',lambda r: requests.append(r.url))
 p.goto(Path('dist/supabase-rls-planner.html').resolve().as_uri())

 p.click('#modeSwitch')
 def run(n=16):
  p.click('#run')
  p.locator('#stop').wait_for(state='hidden',timeout=65000)
  print(p.locator('#status').inner_text(),p.locator('#alert').inner_text(),flush=True)
  assert p.locator('#status').inner_text().startswith(str(n)+' of 16')
 run()

 assert 'Before Allow → After Block · Access removed' in p.text_content('#list')
 with p.expect_download() as result:p.click('#download')
 assert 'Before Allow → After Block · Access removed' in result.value.path().read_text()
 assert 'Admin · Read' in p.inner_text('#delta')
 assert 'Allow → Block' in p.inner_text('#delta')
 with p.expect_download() as d:p.click('#md')
 review=d.value.path().read_text()
 assert '1 removed' in review and 'user_id' not in review
 with p.expect_download() as d:p.click('#saveProject')
 pair=d.value.path().read_text()
 assert '"baseline"' in pair
 # Compare the current plan, then cancel without losing results.
 p.click('#useGuide')
 assert 'case update → public.notes' in p.inner_text('#guideTarget')
 assert '6 of 16' in p.inner_text('#guideDiff')
 p.click('#cancelGuide')
 assert p.inner_text('#status').startswith('16 of 16')
 p.click('#baseline')
 p.click('#removeBase')
 assert 'Run 16' in p.inner_text('#run')
 p.click('#history')
 p.locator('#runs button').first.click()
 assert 'Compare 16' in p.inner_text('#run')
 p.click('#history')
 p.click('#clear')
 assert p.locator('#runs button').count()==0
 p.keyboard.press('Escape')
 p.select_option('#preset','lesson')
 run(15)
 assert p.locator('#list details').count()==1
 assert p.locator('#lesson').is_visible()
 with p.expect_download() as d:p.click('#saveProject')
 save=d.value.path().read_text()

 p.select_option('#preset','tasks')
 with p.expect_file_chooser() as chooser:p.click('#openProject')
 chooser.value.set_files({"name":"project.json","mimeType":"application/json","buffer":save.encode()})
 p.locator('[aria-label="Admin Read Block"]').click()
 run()
 assert 'Expected access block → allow' in p.locator('#changes').inner_text()
 assert 'Observed access' not in p.locator('#changes').inner_text()
 p.locator('[aria-label="Admin Read Allow"]').click()
 run(15)
 p.locator('#filter').click()
 assert p.locator('#list details').count()==16
 with p.expect_download() as d: p.click('#download')
 assert '15 of 16 matched' in d.value.path().read_text()
 p.select_option('#preset','tasks')
 run()
 p.click('#preview')
 assert p.locator('#queries details').count()==16
 p.keyboard.press('Escape')
 p.set_viewport_size({'width':375,'height':840})
 p.evaluate('window.scrollTo(0,0)')

 print(p.evaluate('document.documentElement.scrollWidth'))
 assert p.evaluate('document.documentElement.scrollWidth')==375
 p.click('#preview')
 with p.expect_download() as d:p.click('#save')
 saved=d.value.path().read_text()
 p.keyboard.press('Escape')
 p.select_option('#preset','notes')
 p.click('#preview')
 with p.expect_file_chooser() as chooser: p.click('#load')
 chooser.value.set_files({"name":"plan.json","mimeType":"application/json","buffer":saved.encode()})
 p.click('#edit')
 with p.expect_file_chooser() as chooser:p.click('#importSql')
 sql=Path('examples/tasks.sql').read_text()
 first, second=sql.split('alter table',1)
 chooser.value.set_files([{"name":"02_rules.sql","mimeType":"text/plain","buffer":('alter table'+second).encode()},
                          {"name":"01_table.sql","mimeType":"text/plain","buffer":first.encode()}])
 p.get_by_text("Loaded in order · 01_table.sql → 02_rules.sql").wait_for()
 p.click('#apply')
 run()
 # Use a guided plan without replacing this project's SQL or the extra fields.
 with p.expect_download() as d:p.click('#saveProject')
 original=json.loads(d.value.path().read_text())
 p.click('#useGuide')
 assert p.evaluate('document.documentElement.scrollWidth')==375
 p.click('#applyGuide')
 assert p.inner_text('#status')=='Ready to run'
 with p.expect_download() as d:p.click('#saveProject')
 imported=json.loads(d.value.path().read_text())
 assert imported['sql']==original['sql']
 assert imported['plan']['extra']==original['plan']['extra']
 assert imported['plan']['expect']['owner']==[True,False,False,False]
 p.click('#useGuide')
 assert p.is_disabled('#applyGuide')
 with p.expect_file_chooser() as c:p.click('#useSaved')
 c.value.set_files({"name":"wrong.json","mimeType":"application/json","buffer":b'{}'})
 p.get_by_text('Choose a guided plan.',exact=False).wait_for()
 assert p.is_disabled('#applyGuide')
 with p.expect_file_chooser() as c:p.click('#useSaved')
 data={'format':'guided-1','id':'custom','record':'task','expect':original['plan']['expect']}
 c.value.set_files({"name":"access-plan.json","mimeType":"application/json","buffer":json.dumps(data).encode()})
 p.get_by_text('Saved plan · task',exact=False).wait_for()
 p.click('#applyGuide')
 run()
 p.fill('#table','public.invalid')
 p.click('#run')
 p.locator('#stop').wait_for(state='hidden')
 assert 'does not exist' in p.inner_text('#alert')
 assert not [r for r in requests if r.startswith(('http:','https:'))]
 print('Browser tests passed')
 b.close()
