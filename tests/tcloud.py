# 구글 로그인 방식(파이어베이스) 흐름 시험 — 저장소는 시험용(?fmock, 이 브라우저 안)으로 바꿔서 돌려요.
# 반 만들기(비밀번호 없음) → 명단·회차 → 학생 제출 → 선생님이 풀어 보기 → 새로 고침 → 반 파일로 다른 기기에서 열기 → 명단 고치면 주소 바뀜
# → 새 주소 만들기 → 강점 카드 짧은 주소 → 분석표 내려받기 → 마감 뒤 제출 막기 → 반 지우기
import asyncio, json
from playwright.async_api import async_playwright
B='http://localhost:8800/'; bad=[]
def ck(name,cond,extra=''):
    print(('ok   ' if cond else 'FAIL ')+name, extra if not cond else '')
    if not cond: bad.append(name)
JS_CALL="async (a)=>{ try{ return {ok:await call.apply(null,a)}; }catch(e){ return {err:String(e.message||e)}; } }"
async def main():
    async with async_playwright() as p:
        b=await p.chromium.launch(); c=await b.new_context(viewport={'width':1280,'height':900},accept_downloads=True); errs=[]
        await c.route('https://fonts.googleapis.com/**', lambda r: r.abort())
        t=await c.new_page(); t.on('pageerror',lambda e: errs.append('T '+str(e)))
        await t.goto(B+'teacher.html?fmock'); await t.wait_for_timeout(800)
        ck('처음 화면에 두 방식', await t.locator('#gcl').count()==1 and await t.locator('#wurl').count()==1)
        await t.click('#gcl'); await t.wait_for_selector('#clsNew'); await t.click('#clsNew')
        ck('비밀번호 칸 없음', await t.locator('#clsPw').count()==0)
        await t.click('#clsGo'); ck('반 이름 빈칸 막기', '반 이름' in await t.inner_text('.err'))
        await t.fill('#clsLb','5학년 2반'); await t.click('#clsGo')
        await t.wait_for_selector('#lgo',timeout=20000); ck('반 만들고 바로 들어감(명단 탭)', await t.evaluate("()=>T.tab")=='roster')
        r=await t.evaluate(JS_CALL,['saveRoster','x',[{'no':1,'name':'김하늘','gender':'여'},{'no':2,'name':'박도윤','gender':'남'},{'no':3,'name':'이서아','gender':'여'},{'no':4,'name':'최민준','gender':'남'}]])
        ck('명단 저장', 'ok' in r and len(r['ok'])==4 and all(len(s['code'])==4 for s in r['ok']), str(r)[:200]); roster=r['ok']
        r=await t.evaluate(JS_CALL,['createRound','x','1회차']); ck('회차 만들기', 'ok' in r and r['ok'][-1]['status']=='진행중', str(r)[:200]); rid=r['ok'][-1]['id']
        await t.evaluate("()=>call('teacherInit',T.token).then(init)"); await t.wait_for_timeout(600)
        url=await t.evaluate("()=>T.url"); cid=await t.evaluate("()=>CLOUD.cid()")
        ck('학생용 주소 모양', '?f='+cid+'#' in url, url)
        ck('시트 열기 단추 없음', await t.locator('text=시트 열기').count()==0)
        raw=await t.evaluate("()=>localStorage.getItem('7942_fmock_db')")
        ck('서버 자료에 이름·코드 원문 없음', all(s['name'] not in raw and '"'+s['code']+'"' not in raw for s in roster) and '김하늘' not in raw)
        ck('학생 주소에 이름이 # 뒤에만', '#' in url and '김' not in url.split('#')[0])
        # 학생 제출
        s=await c.new_page(); s.on('pageerror',lambda e: errs.append('S '+str(e))); await s.set_viewport_size({'width':390,'height':844})
        await s.goto(url); await s.wait_for_timeout(1000)
        ck('주소창에서 열쇠 지움', '#' not in s.url and '?f=' not in s.url, s.url)
        ins=s.locator('.codebox input'); ck('코드 4자리 화면', await ins.count()==4)
        for i,ch in enumerate('0000' if roster[0]['code']!='0000' else '9999'): await ins.nth(i).type(ch)
        await s.wait_for_timeout(1500); ck('틀린 코드 안내', '코드가 맞지 않아요' in await s.inner_text('#err'))
        ins=s.locator('.codebox input')
        for i,ch in enumerate(roster[0]['code']): await ins.nth(i).type(ch)
        await s.wait_for_selector('#yesBtn',timeout=10000); ck('내 이름 확인', '김하늘' in await s.inner_text('#app'))
        await s.click('#yesBtn'); await s.wait_for_timeout(400)
        for i in range(await s.locator('textarea[data-a]').count()): await s.fill(f'textarea[data-a="{i}"]','좋아요 친구들')
        await s.click('#nextBtn'); await s.wait_for_timeout(300)
        rows=s.locator('.friend'); ck('친구 이름이 보임', await rows.count()==3 and '박도윤' in await s.inner_text('#app'))
        for k in range(await rows.count()): await rows.nth(k).locator('button').nth(k%3).click()
        for step in range(6):
            if await s.inner_text('#nextBtn')=='제출하기': break
            if await s.locator('select[data-p="0"]').count():
                for k in range(await s.locator('select[data-p]').count()):
                    await s.select_option(f'select[data-p="{k}"]',index=1); await s.fill(f'textarea[data-pr="{k}"]','잘 도와줘요')
            if await s.locator('#msg').count(): await s.fill('#msg','고맙습니다')
            await s.click('#nextBtn'); await s.wait_for_timeout(300)
        await s.click('#nextBtn'); await s.wait_for_timeout(300); await s.click('#mYes'); await s.wait_for_timeout(2000)
        ck('제출 끝 화면', await s.locator('#nextBtn').is_hidden() or '보냈' in await s.inner_text('#app') or '고마' in await s.inner_text('#app'), (await s.inner_text('#app'))[:60])
        raw=await t.evaluate("()=>localStorage.getItem('7942_fmock_db')")
        ck('서버 자료에 주관식 원문 없음', '좋아요 친구들' not in raw and '잘 도와줘요' not in raw and '고맙습니다' not in raw and '김하늘' not in raw)
        r=await t.evaluate(JS_CALL,['getRoundData','x',rid]); d=(r.get('ok') or {}).get('responses') or []
        ck('선생님 화면에서 풀림', len(d)==1 and d[0]['name']=='김하늘' and d[0]['answers'][0]=='좋아요 친구들' and d[0]['message']=='고맙습니다' and len(d[0]['rel'])==3 and d[0]['praise'] and d[0]['praise'][0]['reason']=='잘 도와줘요' and d[0]['praise'][0]['name'], str(r)[:300])
        r=await s.evaluate(JS_CALL,['studentLogin',roster[0]['code']]); ck('다시 들어오면 제출함으로 표시', r.get('ok',{}).get('submitted') is True, str(r)[:120])
        r=await s.evaluate(JS_CALL,['studentSubmit',r['ok']['token'],{'answers':['또'],'rel':{},'praise':[],'conflict':[],'message':''}]); ck('두 번 제출 막기', r.get('err')=='이미 제출했어요.', str(r))
        # 관계표 탭이 그려지는지
        await t.evaluate("()=>{ T.data={}; return loadRound(T.rid).then(function(){ T.tab='matrix'; draw(); }); }"); await t.wait_for_timeout(500)
        ck('관계표에 이름', '김하늘' in await t.inner_text('#view'))
        # 새로 고침: 비밀번호 없이 바로
        await t.reload(); await t.wait_for_selector('#lgo',timeout=15000); ck('새로 고침 뒤 바로 열림', await t.evaluate("()=>T.roster.length")==4)
        # 반 파일 내려받기 → 다른 기기(새 창)에서 가져오기
        await t.evaluate("()=>{ T.tab='settings'; draw(); }"); await t.wait_for_timeout(300)
        async with t.expect_download() as dl: await t.click('#clsFile')
        ff=await dl.value; fpath=await ff.path(); ftxt=open(fpath,encoding='utf-8').read()
        ck('반 파일 내려받기', ff.suggested_filename.endswith('.json') and '김하늘' in ftxt, ff.suggested_filename)
        t2=await c.new_page(); t2.on('pageerror',lambda e: errs.append('T2 '+str(e)))
        await t2.goto(B+'teacher.html?fmock'); await t2.wait_for_timeout(500)
        saved=await t2.evaluate("()=>{ const o={}; for(const k of Object.keys(localStorage)) if(k.indexOf('7942_fcls_')===0){ o[k]=localStorage.getItem(k); localStorage.removeItem(k);} return o; }")
        await t2.evaluate("()=>{ localStorage.removeItem('7942_mode'); localStorage.removeItem('7942_fcid'); localStorage.removeItem('7942_ttok'); }")
        await t2.reload(); await t2.wait_for_timeout(500); await t2.click('#gcl'); await t2.wait_for_selector('#clsNew')
        ck('명단 없는 기기 표시', '이 기기에는 명단 없음' in await t2.inner_text('#root'))
        await t2.click('[data-cid]'); await t2.wait_for_selector('#impF'); ck('명단 없음 안내 화면', '반 파일 가져오기' in await t2.inner_text('#root'))
        async with t2.expect_file_chooser() as fc: await t2.click('#impF')
        await (await fc.value).set_files(fpath); await t2.wait_for_selector('#lgo',timeout=20000)
        ck('반 파일로 다른 기기에서 열림', await t2.evaluate("()=>T.roster.map(s=>s.name).join()")=='김하늘,박도윤,이서아,최민준')
        r=await t2.evaluate(JS_CALL,['getRoundData','x',rid]); ck('다른 기기에서도 주관식 풀림', (r.get('ok') or {}).get('responses',[{}])[0].get('message')=='고맙습니다', str(r)[:200])
        await t2.close()
        await t.evaluate("(o)=>{ for(const k in o) localStorage.setItem(k,o[k]); }", saved)
        # 로그아웃하면 반 목록으로, 다시 누르면 바로
        await t.reload(); await t.wait_for_selector('#lgo',timeout=15000)
        await t.click('#lgo'); await t.wait_for_selector('#clsNew'); await t.click('[data-cid]'); await t.wait_for_selector('#lgo',timeout=15000); ck('로그아웃 뒤 반 목록에서 다시 열기', True)
        # 명단을 고치면 주소가 바뀌고 예전 주소는 안내
        r=await t.evaluate(JS_CALL,['saveRoster','x',[dict(id=s_['id'],no=s_['no'],name=s_['name'],gender=s_['gender']) for s_ in roster]+[{'no':5,'name':'정우진','gender':'남'}]])
        url1=await t.evaluate("()=>T.url"); ck('명단을 고치면 주소가 바뀜', url1!=url and '정우진' not in url1)
        r=await s.evaluate(JS_CALL,['studentLogin',roster[1]['code']]); ck('예전 주소는 새 QR 안내', '주소가 바뀌었어요' in r.get('err',''), str(r)[:120])
        url=url1; await s.goto(url); await s.wait_for_timeout(800)
        r=await s.evaluate(JS_CALL,['studentLogin',roster[1]['code']]); ck('새 주소에 새 친구가 보임', any(f['name']=='정우진' for f in r.get('ok',{}).get('friends',[])), str(r)[:150])
        # 마감 전에 3번 학생이 들어와 있다가, 마감 뒤 제출
        r3=await s.evaluate(JS_CALL,['studentLogin',roster[2]['code']]); tok3=r3['ok']['token']
        # 새 주소 만들기
        await t.click('#lnk'); await t.wait_for_selector('#adNew'); await t.click('#adNew'); await t.click('#adNew'); await t.wait_for_timeout(2500)
        url2=await t.evaluate("()=>T.url"); ck('새 주소가 달라짐', url2!=url and '?f='+cid+'#' in url2)
        r=await s.evaluate(JS_CALL,['studentLogin',roster[1]['code']]); ck('예전 주소는 막힘', '주소가 바뀌었어요' in r.get('err',''), str(r)[:120])
        await s.goto(url2); await s.wait_for_timeout(800)
        r=await s.evaluate(JS_CALL,['studentLogin',roster[0]['code']]); ck('새 주소로 들어옴(코드 그대로)', r.get('ok',{}).get('submitted') is True, str(r)[:120])
        r3=await s.evaluate(JS_CALL,['studentLogin',roster[2]['code']]); tok3=r3['ok']['token']
        await t.evaluate(JS_CALL,['updateRound','x',rid,{'status':'마감'}])
        r=await s.evaluate(JS_CALL,['studentSubmit',tok3,{'answers':['늦음'],'rel':{},'praise':[],'conflict':[],'message':''}]); ck('마감 뒤 제출 막기', r.get('err')=='설문이 마감되었어요.', str(r))
        # 분석표 내려받기
        await t.evaluate("()=>{ document.getElementById('modal').classList.add('hide'); T.tab='matrix'; draw(); }"); await t.wait_for_timeout(300)
        async with t.expect_download() as dl: await t.click('#exp')
        f=await dl.value; body=open(await f.path(),encoding='utf-8-sig').read(); ck('분석표 파일', f.suggested_filename.endswith('.csv') and '김하늘' in body and '호감도' in body, f.suggested_filename)
        # 강점 조사 + 카드 짧은 주소
        r=await t.evaluate(JS_CALL,['createRound','x','성격 강점']); rid2=r['ok'][-1]['id']; st=r['ok'][-1]['settings']; st['kind']='strength'
        await t.evaluate(JS_CALL,['updateRound','x',rid2,{'settings':st}])
        lg=await s.evaluate(JS_CALL,['studentLogin',roster[1]['code']]); ck('강점 회차로 들어옴', lg.get('ok',{}).get('settings',{}).get('kind')=='strength', str(lg)[:150])
        ans=[json.dumps({'k':'strength','v':1,'s':[4,5,3,4,5,4,5,3,2,4,4,4,3,4,4,2,2,2,2,3],'roles':['아이디어를 내는 사람'],'me':'노래를 잘해요'},ensure_ascii=False),'노래를 잘해요']
        r=await s.evaluate(JS_CALL,['studentSubmit',lg['ok']['token'],{'answers':ans,'rel':{},'praise':[],'conflict':[],'message':''}]); ck('강점 제출', r.get('ok') is True, str(r))
        sid=roster[1]['id']; r=await t.evaluate(JS_CALL,['shareCards','x',rid2,[{'sid':sid,'msg':'멋져요'}]]); tok=(r.get('ok') or {}).get(sid,''); ck('카드 주소 만들기', len(tok)==10, str(r))
        r2=await t.evaluate(JS_CALL,['shareCards','x',rid2,[{'sid':sid,'msg':None}]]); ck('다시 보내도 같은 주소', (r2.get('ok') or {}).get(sid)==tok)
        curl=await t.evaluate("(t)=>CLOUD.cardUrl(t)",tok); raw=await t.evaluate("()=>localStorage.getItem('7942_fmock_db')")
        ck('서버 자료에 강점 답·한마디 원문 없음', '노래를 잘해요' not in raw and '멋져요' not in raw and '박도윤' not in raw)
        cp=await c.new_page(); cp.on('pageerror',lambda e: errs.append('C '+str(e))); await cp.goto(curl); await cp.wait_for_timeout(1500); txt=await cp.inner_text('#app')
        ck('학부모 카드 열림', '박도윤' in txt and '멋져요' in txt, txt[:80])
        await cp.goto(curl[:-1]+('A' if curl[-1]!='A' else 'B')); await cp.wait_for_timeout(1200); ck('틀린 카드 주소 안내', '찾지 못했어요' in await cp.inner_text('#app'))
        # 회차 지우기 → 카드도 지워짐
        await t.evaluate(JS_CALL,['deleteRound','x',rid2]); await cp.goto(curl); await cp.wait_for_timeout(1200); ck('회차를 지우면 카드도 닫힘', '찾지 못했어요' in await cp.inner_text('#app'))
        # 반 지우기
        await t.evaluate("()=>{ T.tab='settings'; draw(); }"); await t.wait_for_timeout(300); await t.click('#clsDel'); await t.fill('#clsDelOk','지우기'); await t.click('#modalBox .row button.warn')
        await t.wait_for_selector('#clsNew',timeout=15000); raw=await t.evaluate("()=>localStorage.getItem('7942_fmock_db')")
        ck('반 지우기 뒤 서버에 남은 것 없음', 'classes/' not in raw, raw[:200]); ck('내 반 목록이 비어 있음', '아직 만든 반이 없어요' in await t.inner_text('#root'))
        ck('이 기기 명단도 지워짐', await t.evaluate("()=>Object.keys(localStorage).filter(k=>k.indexOf('7942_fcls_')===0).length")==0)
        # 처음 화면으로 돌아가면 시트 방식 그대로
        await t.click('#clsBack'); await t.wait_for_selector('#wurl'); ck('처음 화면으로', await t.evaluate("()=>!CM()"))
        ck('화면 오류 없음', not errs, str(errs)[:300])
        await b.close()
    print('CLOUD', 'ALL PASS' if not bad else 'FAIL '+str(bad))
asyncio.run(main())
