import { DurableObject } from 'cloudflare:workers';
import {createEngine,stamp,ORIGIN_MATCH_VERSION} from './engine.mjs';
import {advanceLedger} from './journal.mjs';
const UPSTREAM_URL='https://unprocessed-trtc-api.maichouyu.workers.dev/';
const ACTIVE_MS=15000,SLEEP_MS=600000,EMPTY_LIMIT=3;
const json=(x,status=200)=>Response.json(x,{status,headers:{'Cache-Control':'no-store'}});
function validPollRuntime(saved,snap){
  let state=saved&&typeof saved==='object'?saved:{};
  return {mode:state.mode==='sleep'||snap?.noActiveTrains===true?'sleep':'active',
    emptyCount:Math.max(0,Math.min(EMPTY_LIMIT,Number(state.emptyCount)||0)),
    lastAttempt:Number(state.lastAttempt)||snap?.fetchedAt||0,
    retryAfter:Number(state.retryAfter)||0};
}
// Public passenger-information page; parse only displayed train slots and source timestamp.
function parseBRPage(html) {
    const stampText = /id=["']lblData["'][^>]*>([^<]+)/i.exec(html)?.[1];
    const m = /(\d{4})\/(\d{1,2})\/(\d{1,2})\s*(上午|下午)\s*(\d{1,2}):(\d{2}):(\d{2})/.exec(stampText || '');
    if (!m) throw Error('文湖線網頁缺少更新時間');
    const hh = (+m[5] % 12) + (m[4] === '下午' ? 12 : 0);
    const sourceAt = Date.UTC(+m[1], +m[2] - 1, +m[3], hh - 8, +m[6], +m[7]);
    const slots = [...html.matchAll(/id=["']Ypointbox(\d+)["']/gi)];
    if (slots.length < 47) throw Error('文湖線網頁區段格式變更');
    const station = n => 'BR' + String(n).padStart(2,'0');
    const data = [], seen = new Set();
    for (let i=0;i<slots.length;i++) {
        const slot = +slots[i][1];
        if (slot<1 || slot>47) continue;
        const section = html.slice(slots[i].index,slots[i+1]?.index ?? html.length);
        for (const a of section.matchAll(/data-cartweight=["']BR-(up|down)-(\d+\/\d+)["']/gi)) {
            // Hidden template entries are not live trains.
            const tag = section.slice(section.lastIndexOf('<',a.index),section.indexOf('>',a.index)+1);
            if (!/\btrain__item\b/.test(tag) || !/\bshow\b/.test(tag)) continue;
            const direction = a[1].toLowerCase()==='up'?'UP':'DOWN';
            const consist = a[2], key = consist.split('/').map(Number).sort((x,y)=>x-y).join('/');
            if(seen.has(key))continue;
            seen.add(key);
            const high=24-Math.floor((slot-1)/2);
            const from=station(slot%2?high:direction==='UP'?high-1:high);
            const to=slot%2?null:station(direction==='UP'?high:high-1);
            data.push({consist,direction,slot,from,to});
        }
    }
    return {data,sourceAt};
}

export class MetroTracker extends DurableObject {
  constructor(ctx,env){
    super(ctx,env);this.ctx=ctx;this.env=env;this.sql=ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS snapshot (id INTEGER PRIMARY KEY, body TEXT NOT NULL)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS journey_event (trip_id TEXT NOT NULL, kind TEXT NOT NULL, station TEXT NOT NULL, at INTEGER NOT NULL, body TEXT NOT NULL, PRIMARY KEY(trip_id,kind,station,at))');
    this.sql.exec('CREATE INDEX IF NOT EXISTS journey_event_at ON journey_event(at)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS poll_runtime (id INTEGER PRIMARY KEY, body TEXT NOT NULL)');
    let row=this.sql.exec('SELECT body FROM snapshot WHERE id=1').toArray()[0];
    this.snap=row?JSON.parse(row.body):null;
    let runtime=this.sql.exec('SELECT body FROM poll_runtime WHERE id=1').toArray()[0];
    this.poll=validPollRuntime(runtime?JSON.parse(runtime.body):null,this.snap);
    this.engine=createEngine(this.snap?.engine,env.SERVICE_DAY||'auto');this.inflight=null;this.error=null;
  }
  get interval(){return this.poll.mode==='sleep'?SLEEP_MS:ACTIVE_MS;}
  nextDue(){return Math.max(this.poll.lastAttempt+this.interval,this.poll.retryAfter);}
  savePoll(){
    this.sql.exec('INSERT INTO poll_runtime(id,body) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body',JSON.stringify(this.poll));
  }
  saveSnapshot(next,events=[]){
    this.ctx.storage.transactionSync(()=>{
      for(let e of events)this.sql.exec('INSERT OR IGNORE INTO journey_event(trip_id,kind,station,at,body) VALUES(?,?,?,?,?)',e.tripId,e.kind,e.station||'',e.at,JSON.stringify(e));
      if(this.snap?.prunedDay!==next.prunedDay)this.sql.exec('DELETE FROM journey_event WHERE at<?',Date.now()-7*86400000);
      this.sql.exec('INSERT INTO snapshot(id,body) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body',JSON.stringify(next));
      this.savePoll();
    });
    this.snap=next;
  }
  async fetch(request){
    const u=new URL(request.url),path=u.pathname;
    if(path==='/api/north-snapshot')return json(await this.northSnapshot());
    if(path==='/internal/tick'){await this.refresh();return new Response(null,{status:204});}
    if(path==='/api/journeys'){
      const no=u.searchParams.get('trainNo'),line=u.searchParams.get('line'),cutoff=Date.now()-86400000,current=u.searchParams.get('current')==='1';
      let tripId=null,rows=[];
      if(current&&line&&no){tripId=this.snap?.ledger?.[line+':'+no]?.tripId||null;if(tripId)rows=this.sql.exec('SELECT body FROM journey_event WHERE trip_id=? AND at>=? ORDER BY at DESC LIMIT 500',tripId,cutoff).toArray();}
      else if(no){const token=line?'|'+line+':'+no+'|':':'+no+'|';rows=this.sql.exec('SELECT body FROM journey_event WHERE at>=? AND instr(trip_id,?)>0 ORDER BY at DESC LIMIT 500',cutoff,token).toArray();}
      else rows=this.sql.exec('SELECT body FROM journey_event WHERE at>=? ORDER BY at DESC LIMIT 500',cutoff).toArray();
      return json({events:rows.map(r=>JSON.parse(r.body)),tripId,note:'模型推估事件，非官方實測到離站時間；最多最近24小時500筆'});
    }
    await this.refresh();
    if(!this.snap)return json({error:this.error||'等待首筆上游資料',pollState:this.poll.mode,nextPollAt:this.nextDue()},503);
    let {engine,raw,sourceAt,fetchedAt,noActiveTrains=false}=this.snap;
    const tracking=engine.tracking.map(t=>{
      if(t.schedule?.status==='locked'&&engine.matchVersion!==ORIGIN_MATCH_VERSION){
        t={...t,schedule:{status:'none',c:null,day:t.schedule.day}};
      }
      const journey=this.snap.ledger?.[t.line+':'+t.trainNo];
      if(!journey||journey.time!==t._time||journey.destId!==t.destId||journey.direction!==t.direction)return t;
      return {...t,journeyId:journey.tripId,lastStationEvent:journey.lastStationEvent??null};
    });
    return json({raw,tracking,summary:engine.summary,sourceAt,fetchedAt,
      pollIntervalMs:this.interval,updateMode:'adaptive-alarm',pollState:this.poll.mode,
      nextPollAt:this.nextDue(),lastCheckedAt:this.poll.lastAttempt,noActiveTrains,
      ageSeconds:Number.isFinite(sourceAt)?Math.max(0,(Date.now()-sourceAt)/1000):null,
      stale:noActiveTrains||!Number.isFinite(sourceAt)||Date.now()-sourceAt>45000,error:this.error});
  }
  // Independent 15-second demand-driven north cache, shared by all visitors.
  async northSnapshot(){
    if(this.northInflight)return this.northInflight;
    this.northInflight=(async()=>{
      if(!this.northCache)this.northCache=(await this.ctx.storage.get('north-v20-snapshot'))||{official:{},feed:null,lastAttempt:0,errors:{}};
      if(Date.now()-this.northCache.lastAttempt<ACTIVE_MS)return this.northCache;
      this.northCache.lastAttempt=Date.now();
      return this.refreshNorth();
    })().finally(()=>{this.northInflight=null;});
    return this.northInflight;
  }
  async refreshNorth(){
    const n=this.northCache;
    const get=async(url,validate)=>{
      const ac=new AbortController(),timer=setTimeout(()=>ac.abort(),7500);
      try{const r=await fetch(url,{signal:ac.signal,headers:{Accept:'application/json'},cache:'no-store'});
        if(!r.ok)throw Error('HTTP '+r.status);
        const data=await r.json();if(!validate(data))throw Error('資料格式不符');
        return {data,at:Date.now()};
      }finally{clearTimeout(timer);}
    };
    const sources=[
      ['track','https://trainstatus.ntmetro.com.tw/roadmap/circular_data.php',x=>Number(x?.code)===0&&Array.isArray(x.data)&&x.data.every(t=>t.trainSetId!=null&&[1,2].includes(+t.trainDirection)&&Number.isFinite(+t.occupiedTrackId1))],
      ['eta','https://trainstatus.ntmetro.com.tw/roadmap/circular_time.php',x=>Array.isArray(x)&&x.every(t=>typeof t.SID==='string'&&[1,2].includes(+t.PDir)&&t.seconds!=null)],
      ['feed','https://ntmetro-live-api.maichouyu.workers.dev/',x=>Array.isArray(x?.trains)]
    ];
    const brTask = async () => {
      const key = 'br';
      if(n.retryAfter?.[key]>Date.now())return;
      const ac=new AbortController(), timer=setTimeout(()=>ac.abort(),7500);
      try {
        const r=await fetch('https://web.metro.taipei/pages2026/WebCorner/BR',{signal:ac.signal,headers:{Accept:'text/html'},cache:'no-store'});
        if(!r.ok)throw Error('HTTP '+r.status);
        const parsed=parseBRPage(await r.text());
        if(!Number.isFinite(parsed.sourceAt))throw Error('無效更新時間');
        if(!n.official.br || parsed.sourceAt>=n.official.br.sourceAt)
          n.official.br={...parsed,at:Date.now()};
        delete n.errors[key]; if(n.retryAfter)delete n.retryAfter[key];
      }catch(e){
        n.errors[key]=String(e.message||e);
        if(/HTTP (429|503)/.test(n.errors[key]))(n.retryAfter??={})[key]=Date.now()+60000;
      }finally{clearTimeout(timer);}
    };
    await Promise.all([brTask(),...sources.map(async([key,url,validate])=>{
      try{
        if(n.retryAfter?.[key]>Date.now())return;
        const result=await get(url,validate);
        if(key==='feed')n.feed=result.data;
        else n.official[key]={at:result.at,data:key==='track'?result.data.data:result.data};
        delete n.errors[key];if(n.retryAfter)delete n.retryAfter[key];
      }catch(e){
        n.errors[key]=String(e.message||e);
        if(/HTTP (429|503)/.test(n.errors[key]))(n.retryAfter??={})[key]=Date.now()+60000;
      }
    })]);
    await this.ctx.storage.put('north-v20-snapshot',n);
    return n;
  }

  // One shared in-flight cycle for alarm, watchdog and all frontend clients.
  async refresh(){
    if(this.inflight)return this.inflight;
    this.inflight=this.runCycle().finally(()=>{this.inflight=null;});return this.inflight;
  }
  async runCycle(){
    if(Date.now()>=this.nextDue())await this.doRefresh();
    // Persistent single alarm, no setInterval and no waiting inside a DO between polls.
    // The saved poll state prevents visitors and watchdog invocations from bypassing sleep.
    let target=Math.max(this.nextDue(),Date.now()+1000),old=await this.ctx.storage.getAlarm();
    if(old==null||Math.abs(old-target)>1000)await this.ctx.storage.setAlarm(target);
  }
  async doRefresh(){
    this.poll.lastAttempt=Date.now();
    let ac=new AbortController(),timer=setTimeout(()=>ac.abort(),8000),committed=false;
    try{
      let r=await fetch(UPSTREAM_URL,{signal:ac.signal,headers:{Accept:'application/json'},cache:'no-store'});
      if(!r.ok){
        if(r.status===429||r.status===503){const h=r.headers.get('Retry-After');const secs=h==null?NaN:Number(h);const at=Number.isFinite(secs)?Date.now()+secs*1000:Date.parse(h||'');this.poll.retryAfter=Math.max(Date.now()+60000,Number.isFinite(at)?at:0);}
        throw Error('upstream HTTP '+r.status);
      }
      let raw=await r.json();
      if(!Array.isArray(raw.getTrackInfo)||!Array.isArray(raw.getCarWeightByInfoEx))throw Error('上游格式不符');
      // Empty *successful, correctly shaped* track feeds are the only sleep evidence.
      // A feed with old/malformed timestamps is an error, not proof of no trains.
      if(raw.getTrackInfo.length===0){
        this.poll.retryAfter=0;
        this.poll.emptyCount=Math.min(EMPTY_LIMIT,this.poll.emptyCount+1);
        if(this.poll.emptyCount>=EMPTY_LIMIT||this.poll.mode==='sleep'){
          this.poll.mode='sleep';this.poll.emptyCount=EMPTY_LIMIT;
          if(this.snap?.noActiveTrains!==true){
            let sourceAt=Number.isFinite(this.snap?.sourceAt)?this.snap.sourceAt:null;
            let engine={tracking:[],states:[],summary:'目前無在線列車 · 休眠'};
            let next={raw,engine,sourceAt,fetchedAt:Date.now(),ledger:{},noActiveTrains:true,prunedDay:Math.floor((Date.now()+8*3600000)/86400000)};
            this.saveSnapshot(next);committed=true;
            // Preserve stored historical events; end the old in-memory matching/active pointers.
            this.engine=createEngine(null,this.env.SERVICE_DAY||'auto');
          }
          this.error=null;
        }else this.error='空列車清單待確認 '+this.poll.emptyCount+'/'+EMPTY_LIMIT;
        return;
      }
      let ts=raw.getTrackInfo.map(x=>stamp(x.NowDateTime)).filter(Number.isFinite),sourceAt=Math.max(...ts);
      if(!Number.isFinite(sourceAt)||sourceAt>Date.now()+60000)throw Error('上游時間異常');
      if(Date.now()-sourceAt>45000)throw Error('上游資料過期');
      if(this.snap?.noActiveTrains&&Number.isFinite(this.snap.sourceAt)&&sourceAt<=this.snap.sourceAt)throw Error('尚未收到較新的有效列車資料');
      this.poll.mode='active';this.poll.emptyCount=0;this.poll.retryAfter=0;
      if(this.snap&&sourceAt<=this.snap.sourceAt){this.error=null;return;}
      let engine=this.engine.update(raw,sourceAt),ledger=advanceLedger(this.snap?.ledger||{},engine.tracking,sourceAt);
      let next={raw,engine,sourceAt,fetchedAt:Date.now(),ledger:ledger.active,noActiveTrains:false,prunedDay:Math.floor((sourceAt+8*3600000)/86400000)};
      this.saveSnapshot(next,ledger.events);committed=true;this.error=null;
    }catch(e){
      // Errors interrupt the run of consecutive empty confirmations, never start sleep.
      this.error=String(e.message||e);if(this.poll.mode!=='sleep')this.poll.emptyCount=0;
      // If the previous durable snapshot still says no trains, retain sleep until
      // a valid new non-empty snapshot is actually committed.
      if(this.snap?.noActiveTrains===true)this.poll.mode='sleep';
      this.engine=createEngine(this.snap?.engine,this.env.SERVICE_DAY||'auto');
    }finally{
      clearTimeout(timer);if(!committed)this.savePoll();
    }
  }
  async alarm(){await this.refresh();}
}
export default {
  async fetch(request,env){let u=new URL(request.url);if(u.pathname==='/api/snapshot'||u.pathname==='/api/journeys'||u.pathname==='/api/north-snapshot'){if(request.method!=='GET')return new Response('Method not allowed',{status:405});let stub=env.TRACKER.get(env.TRACKER.idFromName('trtc-main'));return stub.fetch(new Request('https://internal'+u.pathname+u.search));}if(u.pathname.startsWith('/api/'))return new Response('Not found',{status:404});return env.ASSETS.fetch(request);},
  async scheduled(controller,env,ctx){
    // Keep existing minute Cron compatible, but only use it once each 10 min as a
    // watchdog/bootstrap if an alarm is missing. It cannot force an upstream poll.
    if(Math.floor(controller.scheduledTime/60000)%10!==0)return;
    const stub=env.TRACKER.get(env.TRACKER.idFromName('trtc-main'));
    ctx.waitUntil(stub.fetch(new Request('https://internal/internal/tick')).then(r=>{if(!r.ok)throw Error('journal tick '+r.status);}));
  }
};
