from pathlib import Path
from playwright.sync_api import sync_playwright

with sync_playwright() as pw:
    b=pw.chromium.launch()
    p=b.new_page(viewport={'width':1200,'height':990})
    p.set_default_timeout(7000)
    requests,errors=[],[]
    p.on('request',lambda r: requests.append(r.url))
    p.on('pageerror',lambda e: errors.append(str(e)[:180]))
    p.goto(Path('dist/supabase-rls-planner.html').resolve().as_uri())
    assert p.is_visible('#guided') and not p.is_visible('#developer')
    p.click('#help')
    assert p.is_visible('#gGuide')
    p.keyboard.press('Escape')
    p.click('#gDemo')
    p.click('#gStop')
    assert 'stopped' in p.inner_text('#gMessage')
    def example():
        p.click('#gDemo')
        p.locator('#gStop').wait_for(state='hidden',timeout=80000)
        assert p.is_visible('#gResult'),p.inner_text('#gMessage')
        print(p.inner_text('#gTitle'),p.inner_text('#gChanged'),flush=True)
    example()
    assert 'All 16' in p.inner_text('#gTitle')
    assert 'An admin can no longer delete this case update' in p.inner_text('#gChanged')
    p.click('#gEdit')
    p.click('[aria-label="Other user · View"]')
    assert not p.is_visible('#gResult')
    example()
    assert '1 of 16' in p.inner_text('#gTitle')
    assert 'Other user · View' in p.inner_text('#gIssues')
    p.click('[data-app="custom"]')
    assert not p.is_visible('#gDemo')
    p.fill('#gRecord','invoice')
    p.click('#gOwn')
    prompt=p.input_value('#gPrompt')
    assert '"invoice"' in prompt
    response='\n'.join(prompt.splitlines()[-6:])
    p.fill('#gReply',response)
    p.click('#gCompare')
    assert '16 of 16' in p.inner_text('#gTitle')
    assert p.inner_text('#gNumbers .unsure strong')=='16'
    p.fill('#gReply',response.replace('UNKNOWN','YES',1).replace('UNKNOWN','NO',1))
    assert not p.is_visible('#gResult')
    p.click('#gCompare')
    assert p.inner_text('#gNumbers .diff strong')=='1'
    assert p.inner_text('#gNumbers .matches strong')=='1'
    assert p.inner_text('#gNumbers .unsure strong')=='14'
    assert p.locator('#gRows p').count()==16
    with p.expect_download() as d:p.click('#gExport')
    summary=d.value.path().read_text()
    assert 'Builder reply' in summary and 'invoice' in summary and 'Unknown' in summary
    p.fill('#gReply',response.replace('Owner','Other user'))
    p.click('#gCompare')
    assert 'exactly once' in p.inner_text('#gNotice')
    p.fill('#gRecord','bill')
    p.click('#gOwn')
    p.fill('#gReply',response)
    p.click('#gCompare')
    assert 'current request' in p.inner_text('#gNotice')
    p.click('[aria-label="Owner · Delete"]')
    with p.expect_download() as d:p.click('#gSave')
    saved=d.value.path().read_bytes()
    p.click('[data-app="journal"]')
    with p.expect_file_chooser() as chooser:p.click('#gOpen')
    chooser.value.set_files({"name":"access-plan.json","mimeType":"application/json","buffer":saved})
    p.get_by_text('Plan opened.',exact=False).wait_for()
    assert p.input_value('#gRecord')=='bill'
    assert p.inner_text('[aria-label="Owner · Delete"]')=='No'
    p.click('#modeSwitch')
    p.click('#modeSwitch')
    assert p.input_value('#gRecord')=='bill'
    p.click('#gOwn')
    p.fill('#gReply','\n'.join(p.input_value('#gPrompt').splitlines()[-6:]))
    p.click('#gCompare')
    for w in [320,375,390,768,940,1200]:
        p.set_viewport_size({'width':w,'height':840})
        assert p.evaluate('document.documentElement.scrollWidth')==w,w
    assert not errors,errors
    assert not [r for r in requests if r.startswith(('http:','https:'))]
    print('Guided browser tests passed')
    b.close()
