from pathlib import Path
import tempfile
from playwright.sync_api import sync_playwright

# A made-up project. The key is built from pieces so this file holds nothing key-shaped.
key = 'sk_' + 'live_' + 'a1B2c3D4e5F6g7H8i9J0k1L2'
root = Path(tempfile.mkdtemp()) / 'shop'
(root / 'src').mkdir(parents=True)
(root / 'supabase').mkdir()
(root / 'node_modules' / 'x').mkdir(parents=True)
(root / 'src' / 'pay.js').write_text('const k = "' + key + '";\n')
(root / 'node_modules' / 'x' / 'i.js').write_text('const k = "' + key + '";\n')
(root / '_headers').write_text('/*\n  Cache-Control: no-store\n')
(root / 'supabase' / 'config.toml').write_text('[auth]\nminimum_password_length = 6\n[auth.email]\nenable_confirmations = false\n')

with sync_playwright() as pw:
 b=pw.chromium.launch()
 p=b.new_page(viewport={'width':1230,'height':990})
 p.set_default_timeout(15000)
 p.on('pageerror',lambda e:print('err',str(e)[:330],flush=True))
 requests=[]
 p.on('request',lambda r: requests.append(r.url))
 p.goto(Path('dist/supabase-rls-planner.html').resolve().as_uri())
 p.click('#modeSwitch')
 p.click('#appOpen')
 p.set_input_files('#appFolder',str(root))
 p.locator('#appSave').wait_for(state='visible')
 status=p.inner_text('#appStatus')
 print(status,flush=True)
 assert status.startswith('Weak · 3 files read · 1 weak · 4 to review')
 out=p.inner_text('#appOut')
 assert 'Stripe live secret key in src/pay.js, line 1' in out
 assert 'confirming their email' in out and 'node_modules' not in out
 assert 'Website safety headers' in out and 'No content security policy' in out
 assert '--online' in out
 assert key not in p.content()
 with p.expect_download() as d:p.click('#appSave')
 report=d.value.path().read_text()
 assert 'src/pay.js, line 1' in report and key not in report
 p.set_viewport_size({'width':380,'height':800})
 box=p.locator('#appDialog').bounding_box()
 assert box['x']>=0 and box['x']+box['width']<=380
 assert all(u.startswith(('file:','blob:','data:')) for u in requests),requests
 print('OK: app files check',flush=True)
 b.close()
