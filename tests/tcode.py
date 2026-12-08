# 반 코드(5자리) → 내 코드(4자리) 안내 시험: 반 코드로 들어오면 초록 안내, 4자리 칸에 5자리를 넣으면 안내
import os, asyncio, json, urllib.request
from playwright.async_api import async_playwright
C=json.load(open('/tmp/share.json')); bad=[]
def ck(n,c,x=''):
    print(('ok   ' if c else 'FAIL ')+n, '' if c else x)
    if not c: bad.append(n)
async def route(r):
    port=8798 if 'AKfycbyMtTZkspnQU8jaPJrW2kTmHVFgpOlho' in r.request.url else 8799
    resp=urllib.request.urlopen(urllib.request.Request(f'http://localhost:{port}/',data=(r.request.post_data or '').encode()))
    await r.fulfill(status=200,body=resp.read(),headers={'Content-Type':'application/json','Access-Control-Allow-Origin':'*'})
async def main():
    async with async_playwright() as p:
        b=await p.chromium.launch(); c=await b.new_context(viewport={'width':390,'height':844}); errs=[]
        await c.route('https://fonts.googleapis.com/**', lambda r: r.abort()); await c.route('https://script.google.com/**', route)
        pg=await c.new_page(); pg.on('pageerror',lambda e: errs.append(str(e)))
        await pg.goto('http://localhost:8800/'); await pg.wait_for_timeout(800)
        ins=pg.locator('.codebox input'); ck('처음엔 반 코드 5칸', await ins.count()==5)
        ck('반 코드 화면에 다음 단계 안내', '내 코드 4자리' in await pg.inner_text('#app'))
        for i,ch in enumerate(C['cc']): await ins.nth(i).type(ch)
        await pg.wait_for_timeout(1500); t=await pg.inner_text('#app')
        ck('반 코드 확인 → 4칸', await pg.locator('.codebox input').count()==4)
        ck('초록 안내', '반 코드를 확인했어요' in t and '5자리 반 코드가 아니에요' in t, t[:150])
        ins=pg.locator('.codebox input')
        for i,ch in enumerate('1234'): await ins.nth(i).type(ch) if i<3 else None
        await ins.nth(3).focus(); await pg.keyboard.type('5'); await pg.wait_for_timeout(1500)
        await pg.goto('http://localhost:8800/'); await pg.wait_for_timeout(800)
        ins=pg.locator('.codebox input'); ck('다시 열면 바로 4칸', await ins.count()==4)
        ck('새로 열면 확인 문구 없이 연결 안내', '우리 반에 들어와 있어요' in await pg.inner_text('#app') and '반 코드를 확인했어요' not in await pg.inner_text('#app'))
        await ins.nth(0).focus()
        await pg.evaluate("()=>{ const el=document.querySelector('.codebox input'); const dt=new DataTransfer(); dt.setData('text','48271'); el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true})); }")
        await pg.wait_for_timeout(300); ck('5자리 붙여 넣기 안내', '5자리는 반 코드예요' in await pg.inner_text('#err'))
        ck('다른 반 바꾸기 글귀', await pg.locator('#chg').inner_text()=='다른 반으로 바꾸기 (반 코드 5자리)')
        ck('화면 오류 없음', not errs, str(errs))
        await b.close()
    print('CODE', 'ALL PASS' if not bad else 'FAIL '+str(bad))
asyncio.run(main())
