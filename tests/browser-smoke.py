"""Local Chromium integration test; uses mocked public feed, never TDX credentials."""
import json,threading,time,os,datetime,subprocess
from http.server import ThreadingHTTPServer,SimpleHTTPRequestHandler
from pathlib import Path
from playwright.sync_api import sync_playwright
root=Path(__file__).resolve().parents[1]
now=time.time();tz=datetime.timezone(datetime.timedelta(hours=8));day=datetime.datetime.fromtimestamp(now,tz).strftime('%Y-%m-%d')
mid=datetime.datetime.fromtimestamp(now,tz).replace(hour=0,minute=0,second=0,microsecond=0).timestamp();sec=int(now-mid)
published=[]
frame_ready=threading.Event()
reject_upload=threading.Event()
upload_rejected=threading.Event()
class Handler(SimpleHTTPRequestHandler):
 def do_POST(self):
  assert self.path=='/api/tra-positions'
  assert self.headers.get('Authorization')=='Bearer test-position-token'
  frame=json.loads(self.rfile.read(int(self.headers['Content-Length'])))
  if reject_upload.is_set():
   self.send_response(503);self.end_headers();upload_rejected.set();return
  if frame['positions']:
   published.append(frame);frame_ready.set()
  self.send_response(204);self.end_headers()
 def __init__(self,*a,**k):super().__init__(*a,directory=str(root/'public'),**k)
 def do_GET(self):
  path=self.path.split('?')[0]
  if path=='/api/tra-positions':
   if not frame_ready.wait(10):
    self.send_error(503);return
   frame=published[-1]
   train=frame['positions'][0]
   terminal={**train,'key':day+':4041','no':'4041','from':train['dest'],'to':None,'finished':True}
   intermediate={**terminal,'key':day+':4042','no':'4042','from':'1020','finished':False}
   frame={**frame,'positions':[*frame['positions'],terminal,intermediate]}
   data=('data: '+json.dumps(frame)+'\n\n').encode()
   self.send_response(200);self.send_header('Content-Type','text/event-stream');self.end_headers()
   try:self.wfile.write(data)
   except BrokenPipeError:pass
   return
  if path.startswith('/api/'):
   r={}
   if path=='/api/tra-snapshot':
    r={'sourceAt':int(time.time()*1000),'fetchedAt':int(time.time()*1000),'scheduleRevision':'mock1','trains':[{'key':day+':129','no':'129','day':day,'type':'1108','delay':0,'current':{'id':'1010','index':1,'time':int(now*1000),'seen':int(now*1000),'stop':False,'section':0},'lastSeen':int(time.time()*1000),'sourceAt':int(time.time()*1000),'hidden':False}]}
   elif path=='/api/tra-history':
    r={'history':[{'id':'1000','index':0,'time':int(now*1000)-240000}]}
    if '%3A3888' in self.path:r={'history':[{'id':'4220','index':0,'time':int((now-7200)*1000),'reportedDelay':0},{'id':'4190','index':3,'time':int((now-6000)*1000),'reportedDelay':6}],'delays':[[int((now-7300)*1000),0],[int((now-6100)*1000),6]]}
    if '%3A3777' in self.path:r={'history':[],'delays':[]}
   elif path=='/api/tra-timetable':
    ran=[{'id':'4220','arr':sec-7200,'dep':sec-7200},{'id':'4200','arr':sec-6660,'dep':sec-6600},{'id':'4190','arr':sec-6360,'dep':sec-6300},{'id':'4170','arr':sec-5400,'dep':sec-5400}]
    r={'scheduleRevision':'mock1','schedules':[*({'day':day,'no':no,'type':'1131','name':'區間','direction':0,'stops':ran} for no in ('3888','3777')),{'day':day,'no':'129','type':'1108','name':'自強','direction':1,'stops':[{'id':'1000','arr':sec-300,'dep':sec-300},{'id':'1020','arr':sec+300,'dep':sec+360},{'id':'1080','arr':sec+1800,'dep':sec+1860}]},{'day':day,'no':'3999','type':'1131','name':'區間','direction':1,'stops':[{'id':'4220','arr':sec+3600,'dep':sec+3600},{'id':'4400','arr':sec+7200,'dep':sec+7200}]}]}
   else:r={'error':'mock unavailable for metro'}
   data=json.dumps(r).encode();self.send_response(200 if 'tra-' in path else 503);self.send_header('Content-Type','application/json');self.end_headers();self.wfile.write(data)
  else:super().do_GET()
 def log_message(self,*a):pass
httpd=ThreadingHTTPServer(('127.0.0.1',0),Handler);threading.Thread(target=httpd.serve_forever,daemon=True).start()
url='http://127.0.0.1:'+str(httpd.server_port)
mac=subprocess.Popen(['node',str(root/'tools/tra-mac.mjs')],env={**os.environ,'TRA_ORIGIN':url,'TRA_POSITION_TOKEN':'test-position-token'})
try:
 assert frame_ready.wait(12),'Mac runner produced no positions'
 reject_upload.set()
 assert upload_rejected.wait(5),'Mac runner did not publish again'
 reject_upload.clear()
 frame_ready.clear()
 assert frame_ready.wait(5),'Mac runner did not recover'
 assert published[-1]['publishedAt']-published[-2]['publishedAt']>=800
 assert published[-1]['positions'][0]['validParticles']==256
 print('PASS Mac runner: local 256-particle computation, repeated upload and recovery after HTTP 503')
 with sync_playwright() as p:
  b=p.chromium.launch(executable_path='/usr/bin/chromium',headless=True,args=['--no-sandbox'])
  for beta in ['2.2.6','3.0beta1',None,'3.0beta2','3.0beta3','3.0beta4','3.0beta5','3.0beta6','3.0beta7','3.0beta8','3.0beta9','3.0beta10','3.0beta11','3.0beta12','3.0beta13','3.0beta14','3.0beta15','3.0beta16','3.0beta17','3.0beta18','3.0beta19','3.0beta20','3.0beta21','3.0beta22','3.0beta23','3.0beta24','3.0beta25','3.0beta26','3.0beta27','3.0beta28','3.0beta29','3.0beta30','3.0beta31','3.0beta32']:
   page=b.new_page(viewport={'width':390,'height':844},is_mobile=True,has_touch=True,device_scale_factor=1,geolocation={'longitude':121.464,'latitude':25.015},permissions=['geolocation'])
   errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
   # Block internet to exercise real local fallback; default uses existing SVG.
   page.route('**/*',lambda route:route.continue_() if route.request.url.startswith(url) else route.abort())
   page.goto(url+('/?v='+beta if beta else '/'),wait_until='domcontentloaded',timeout=30000)
   if beta=='3.0beta1':
    page.wait_for_selector('.tra-marker',timeout=40000)
    page.locator('#traList').click()
    page.wait_for_selector('[data-tra-key]')
    page.locator('#traQuery').fill('129')
    assert page.locator('[data-tra-key]').count()==1
    page.locator('[data-tra-key]').click()
    page.wait_for_selector('#traBetaInfo:not([hidden])')
    assert '256/256' in page.locator('#traBetaInfo').inner_text()
    print('PASS mobile browser: real Web Worker, mock 129, marker, search, 256 particles, detail')
   elif beta in (None,'3.0beta2','3.0beta3','3.0beta4','3.0beta5','3.0beta6','3.0beta7','3.0beta8','3.0beta9','3.0beta10','3.0beta11','3.0beta12','3.0beta13','3.0beta14','3.0beta15','3.0beta16','3.0beta17','3.0beta18','3.0beta19','3.0beta20','3.0beta21','3.0beta22','3.0beta23','3.0beta24','3.0beta25','3.0beta26','3.0beta27','3.0beta28','3.0beta29','3.0beta30','3.0beta31','3.0beta32'):
    assert page.locator('h1 small').inner_text()=='v3.0'
    page.wait_for_selector('.tra-icon .trainpin:text-is("4042")')
    assert page.locator('.tra-icon .trainpin:text-is("4041")').count()==0
    page.locator('[data-page="search"]').click()
    page.locator('#search').fill('129')
    page.locator('[data-tra-key]').click()
    page.wait_for_selector('#v1DetailPage:not(.hidden) .v1TripRow')
    assert '到站／發車時刻表' in page.locator('#v1DetailTimeline').inner_text()
    assert page.locator('.tra-dest').inner_text().split('\n')==['往 桃園','E500 推拉式']
    dot="()=>parseFloat(document.querySelector('#v1DetailTimeline .v1TripTrack').style.getPropertyValue('--v1-trip-progress'))"
    before=page.evaluate(dot);page.wait_for_function("old=>("+dot+")()>old",arg=before,timeout=8000)
    stops=page.locator('#v1DetailTimeline .v1TripRow').count()
    page.locator('#traPassing').click()
    assert page.locator('#v1DetailTimeline .v1TripRow').count()>stops
    assert '最多內插 5 個通過站' in page.locator('#v1DetailTimeline').inner_text()
    page.wait_for_function("() => { const text=document.querySelector('#v1DetailTimeline').innerText; return text.includes('模擬 P50') && !/推算中|推算失敗/.test(text); }",timeout=60000)
    upcoming=page.locator('#v1DetailTimeline .v1TripRow').filter(has=page.get_by_text('板橋',exact=True))
    assert upcoming.locator('.v1TimeEntry').count()==2
    assert all(not value.strip() for value in upcoming.locator('.v1TimeEntry b').all_text_contents())
    page.locator('#v1Back').click()
    assert page.locator('#search').input_value()=='129'
    page.locator('[data-tra-key]').click()
    page.locator('#v1Track').click()
    assert page.locator('#follow').evaluate("(button) => button.classList.contains('active')")
    assert '129次' in page.locator('#detail .v1Mini').inner_text()
    assert page.locator('#detail .tra-leg').inner_text().split()==['臺北','板橋']
    assert ' → ' in page.locator('#detail .tra-mini-foot').inner_text()
    assert not page.locator('#traBetaPanel').is_visible()
    page.locator('[data-page="station"]').click()
    page.wait_for_selector('[data-nearby] [data-station]')
    assert page.locator('[data-nearby] [data-station]').count()==5
    assert not page.locator('#regionTabs').is_visible()
    if beta is None:
     for region in ('north','ty','tc','kh'):
      page.locator('[data-region-board="'+region+'"]').click()
      assert page.locator('#regionalArea').is_visible() and page.locator('#regionalStation').is_visible(),region
      assert not page.locator('#coreArea').is_visible()
      page.locator('.tra-metro-head button').click()
      assert not page.locator('#regionalArea').is_visible()
     page.locator('[data-region-board="kh"]').click()
     page.locator('[data-page="map"]').click()
     assert page.locator('#coreArea').is_visible() and not page.locator('#regionalArea').is_visible()
     page.locator('[data-page="station"]').click()
     print('PASS 3.0 region boards reachable and left again')
     assert not page.locator('#coreArea').is_visible()
     board_open=lambda:page.evaluate("!document.querySelector('#traPids').hidden")
     # A train that has not departed can be searched and opened, from the search page and from a board.
     page.locator('[data-page="search"]').click()
     page.locator('#search').fill('');page.wait_for_timeout(100)
     assert '3999次' not in page.locator('#traResults').inner_text()
     page.locator('#search').fill('台南')
     waiting=page.locator('[data-tra-key$=":3999"]')
     assert '尚未發車' in waiting.inner_text() and '從臺南開出' in waiting.inner_text()
     waiting.click()
     summary=page.locator('#v1DetailSummary')
     assert '3999次區間' in summary.inner_text() and '尚未發車' in summary.inner_text() and '往 高雄' in summary.inner_text()
     assert not page.locator('#v1Track').is_visible() and not page.locator('.v1TripMarker').is_visible()
     assert page.locator('#v1DetailTimeline .v1TripRow').count()==2
     page.locator('#traPassing').click()
     assert page.locator('#v1DetailTimeline .v1TripRow').count()>5
     page.wait_for_function("() => { const text=document.querySelector('#v1DetailTimeline').innerText; return text.includes('模擬 P50') && !/推算中|推算失敗/.test(text); }",timeout=60000)
     page.locator('#v1Back').click();page.locator('#v1DetailPage').wait_for(state='hidden')
     # Today's finished runs keep their delays; one whose records are gone says so.
     for no,expected in (('3888','+6'),('3777','沒有保留誤點紀錄')):
      page.locator('[data-page="search"]').click();page.locator('#search').fill(no)
      page.locator('[data-tra-key$=":'+no+'"]').click()
      page.wait_for_function("text=>document.querySelector('#v1DetailPage').innerText.includes(text)",arg=expected,timeout=8000)
      assert '已結束行程' in summary.inner_text()
      page.locator('#v1Back').click();page.locator('#v1DetailPage').wait_for(state='hidden')
     page.locator('[data-page="map"]').click();assert not page.locator('#v1OpenDetail').is_visible()
     page.locator('[data-page="station"]').click();page.locator('#traStationSearch').fill('高雄')
     page.locator('[data-results] [data-kind="tra"]').first.click()
     # A swipe over a row does nothing; a tap works even when no click event follows it.
     touch="""dx=>{const b=document.querySelector('#traPids button.tra-pids-row'),r=b.getBoundingClientRect(),x=r.x+60,y=r.y+r.height/2;
      const at=(type,x)=>{const t=new Touch({identifier:1,target:b,clientX:x,clientY:y}),up=type==='touchend';
       return b.dispatchEvent(new TouchEvent(type,{bubbles:true,cancelable:true,touches:up?[]:[t],changedTouches:[t]}))};
      at('touchstart',x);return at('touchend',x+dx)}"""
     assert page.evaluate(touch,80) and board_open()
     assert not page.evaluate(touch,2)
     page.wait_for_function("() => /3999次/.test(document.querySelector('#v1DetailSummary').innerText)")
     page.locator('#v1Back').click();page.locator('#v1DetailPage').wait_for(state='hidden')
     # The other two faces are chosen in settings, list the same trains and open them too.
     for look in ('flap','led','modern'):
      page.locator('[data-page="more"]').click();page.locator('#traPidsLooks label:has([value='+look+'])').click()
      page.locator('[data-page="station"]').click();page.locator('#traStationSearch').fill('高雄')
      page.locator('[data-results] [data-kind="tra"]').first.click()
      assert page.evaluate("[document.querySelector('#traPids').dataset.look,localStorage.getItem('railway-live:pids-look')]")==[look,look]
      train=page.locator('#traPids button.tra-pids-row:not([disabled])');assert train.count()==1
      page.wait_for_function("()=>{const t=document.querySelector('#traPids button.tra-pids-row:not([disabled])').textContent.replace(/\\s/g,'');return t.includes('3999')&&t.includes('高雄')}",timeout=8000)
      train.tap();page.wait_for_function("() => /3999次/.test(document.querySelector('#v1DetailSummary').innerText)")
      page.locator('#v1Back').click();page.locator('#v1DetailPage').wait_for(state='hidden')
     page.locator('#traStationSearch').fill('板橋')
     page.locator('[data-results] [data-kind="tra"]').first.click()
     board=page.locator('#traPids');row=board.locator('button.tra-pids-row')
     assert '板橋車站 · 模擬看板' in board.inner_text() and '北上' in board.inner_text()
     row.first.wait_for();assert row.count()==1 and board.locator('.down button.tra-pids-row').count()==1
     assert row.locator(':scope > span').all_inner_texts()[1:]==['桃園','129','自強號','-','準點']
     fits="[...document.querySelectorAll('#traPids button.tra-pids-row>span')].every(x=>x.scrollWidth<=x.clientWidth+1)"
     assert page.evaluate(fits)
     board.get_by_role('button',name='轉為橫式').click()
     assert page.evaluate("document.querySelector('.tra-pids-stage').className").endswith('turned wide') and page.evaluate(fits)
     board.get_by_role('button',name='轉為直式').click()
     row.tap();board.wait_for(state='hidden')
     # The tap must not fall through to the timetable underneath.
     page.wait_for_timeout(400);assert not board.is_visible() and page.locator('#v1DetailPage').is_visible()
     # A station in the train's timetable opens its board, over the timetable.
     page.locator('#v1DetailPage [data-trip-station="1080"]').click()
     assert '桃園車站 · 模擬看板' in board.inner_text()
     assert row.first.locator('span').all_inner_texts()[-1]=='不載客'
     page.keyboard.press('Escape');assert page.locator('#v1DetailPage').is_visible();page.locator('#v1Back').click()
     page.locator('[data-page="station"]').click()
     page.locator('#traStationSearch').fill('')
     assert '板橋' in page.locator('[data-recent]').inner_text()
     page.locator('#traStationPage details',has_text='屏東線').locator('summary').click()
     assert page.locator('#traStationPage details[open] [data-station]').first.inner_text().startswith('臺鐵')
     # Metro stations keep their own board, behind a way back.
     page.locator('#traStationSearch').fill('台北車站')
     page.locator('[data-results] [data-station="BL12"]').click()
     assert page.locator('#platformView').is_visible() and page.locator('#platformStation').input_value()=='BL12'
     page.locator('.tra-metro-head button').click();assert not page.locator('#coreArea').is_visible()
     page.locator('[data-results] [data-kind="metro"]').first.wait_for()
     page.locator('#traStationSearch').fill('BR10');page.locator('[data-results] [data-station="BR10"]').click()
     assert page.locator('#regionalArea').is_visible()
     page.locator('[data-page="map"]').click();assert page.locator('#coreArea').is_visible() and not page.locator('#traStationPage').is_visible()
     page.locator('[data-page="station"]').click();assert not page.locator('#coreArea').is_visible()
     page.locator('[data-page="map"]').click()
     locate=page.locator('#traLocate')
     # Permission is already granted, so the dot appears without moving the map.
     page.wait_for_selector('.tra-me b')
     assert locate.get_attribute('aria-pressed')=='true'
     follow=page.locator('#follow')
     if not follow.evaluate("b => b.classList.contains('active')"):follow.click()
     locate.click()
     assert locate.evaluate("b => b.classList.contains('active')")
     assert not follow.evaluate("b => b.classList.contains('active')")
     centred='''() => {const m=document.querySelector('#map').getBoundingClientRect(),d=document.querySelector('.tra-me b').getBoundingClientRect();
      return Math.hypot(d.x+d.width/2-m.x-m.width/2,d.y+d.height/2-m.y-m.height/2)<3;}'''
     page.wait_for_function(centred,timeout=5000)
     page.context.set_geolocation({'longitude':121.466,'latitude':25.016,'accuracy':20})
     page.wait_for_timeout(1500)
     page.wait_for_function(centred,timeout=5000)
     page.locator('#fit').click()
     assert not locate.evaluate("b => b.classList.contains('active')")
     locate.click()
     page.wait_for_function(centred,timeout=5000)
     follow.click()
     assert not locate.evaluate("b => b.classList.contains('active')")
     assert page.locator('.tra-me').count()==1
     follow.click();locate.click();locate.click()
     assert page.locator('.tra-me').count()==0 and locate.get_attribute('aria-pressed')=='false'
     admin_state={'authorized':False,'override':{}}
     def admin_api(route):
      path=route.request.url.rsplit('/',1)[-1]
      method=route.request.method
      if path=='login':
       admin_state['authorized']=True
       route.fulfill(json={'ok':True})
      elif not admin_state['authorized']:
       route.fulfill(status=401,json={'error':'請先登入'})
      elif method=='PUT':
       body=route.request.post_data_json
       assert body['day']==day and body['no']=='129'
       admin_state['override']={key:value for key,value in body.items() if key not in ('day','no') and value}
       route.fulfill(json={'ok':True,'override':admin_state['override']})
      else:
       route.fulfill(json={'day':day,'models':['E500_PP','E1000'],
        'trains':[{'day':day,'no':'129','name':'自強','override':admin_state['override']}]})
     page.route('**/api/tra-admin/*',admin_api)
     page.locator('[data-page="more"]').click()
     page.get_by_text('臺鐵車次管理',exact=True).click()
     page.get_by_label('管理員帳號').fill('admin')
     page.get_by_label('密碼',exact=True).fill('mock-admin-password')
     page.get_by_role('button',name='登入',exact=True).click()
     page.get_by_label('動力車型').select_option('E1000')
     page.get_by_label('前端車頭',exact=False).fill('E1019')
     page.get_by_label('後端車頭').fill('E1020')
     page.get_by_role('button',name='新增車廂組').click()
     page.get_by_role('button',name='新增車廂組').click()
     first=page.locator('.tra-admin-car-group').nth(0)
     second=page.locator('.tra-admin-car-group').nth(1)
     first.get_by_label('車廂型號').fill('PPT1000')
     first.get_by_label('節數').fill('4')
     second.get_by_label('車廂型號').fill('PPT2000')
     second.get_by_label('節數').fill('8')
     page.get_by_role('button',name='儲存',exact=True).click()
     page.get_by_text('已儲存 129 次',exact=True).wait_for()
     assert admin_state['override']=={'model':'E1000','frontUnit':'E1019','rearUnit':'E1020',
      'carGroups':[{'model':'PPT1000','count':4},{'model':'PPT2000','count':8}]}
     page.get_by_role('button',name='還原此車次').click()
     page.get_by_text('已還原 129 次',exact=True).wait_for()
     assert not admin_state['override']

    print('PASS mobile Beta 15: SSE, map, search, timetable and GPS 5 stations')
   else:
    assert page.locator('#traBetaStatus').count()==0
    assert '2.2.6' in page.locator('h1').inner_text()
    print('PASS browser ?v=2.2.6: previous release, no beta UI')
   assert not errors,errors
   page.close()
  b.close()
finally:
 mac.terminate()
 mac.wait(timeout=5)
 httpd.shutdown()
