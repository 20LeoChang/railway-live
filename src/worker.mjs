import {TraCache} from './tra.mjs';
export {TraCache};
import { DurableObject } from 'cloudflare:workers';
import {createEngine,stamp,ORIGIN_MATCH_VERSION} from './engine.mjs';
import {advanceLedger} from './journal.mjs';
import {parseCorner,CORNER_ROUTES} from './corner.mjs';
import {D0} from './data.mjs';
import {BR,highPlans,northPlans} from './plans.mjs';
const STATION_IDS=[...new Set([...BR,...Object.keys(D0.stations).filter(id=>/^(BL|R|G|O)\d{2}$/.test(id))])].sort((a,b)=>Number(!a.startsWith('BR'))-Number(!b.startsWith('BR'))||a.localeCompare(b));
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
    this.cornerPages=this.snap?.cornerPages||{};this.cornerAttempts={};this.cornerInflight={};this.cornerErrors={};this.cornerCursor={};this.netActive=0;this.netQueue=[];this.cornerRetry=0;this.stationNextStart=0;
  }
  // Shared network slot pool (including overview, raw feed, north and station HTML).
  async withNetwork(fn) {
    if(this.netActive>=6)await new Promise(resolve=>this.netQueue.push(resolve));
    else this.netActive++;
    try{return await fn();}
    finally{const next=this.netQueue.shift();if(next)next();else this.netActive--;}
  }
  async loadNorth(){
    if(!this.northLoad)this.northLoad=this.ctx.storage.get('north-v20-snapshot').then(n=>{
      this.northCache=n||{official:{},feed:null,lastAttempt:0,errors:{}};this.northCache.errors??={};this.northCache.official??={};
      this.cornerRetry=this.northCache.cornerRetry||0;return this.northCache;
    });
    return this.northLoad;
  }
  backoffCorner(r){
    const h=r.headers.get('Retry-After'),secs=h==null?NaN:Number(h);
    this.cornerRetry=Math.max(this.cornerRetry,Date.now()+60000,Number.isFinite(secs)?Date.now()+secs*1000:Date.parse(h||'')||0);
    if(this.northCache){this.northCache.cornerRetry=this.cornerRetry;this.northCache.brNext=this.cornerRetry;}
  }
  persistNorth(n){
    try{const result=northPlans(n.official,n.planStates||{},Date.now(),this.env.SERVICE_DAY||'auto',!!n.roundCompletedAt||this.cornerRetry>Date.now());
    n.planStates=result.states;n.official.fixedPlans=result.live;delete n.errors.plans;}catch(e){n.errors.plans=String(e.message||e);}
    return this.ctx.storage.put('north-v20-snapshot',n);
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
    if(path==='/api/north-snapshot'){await this.loadNorth(); await this.refreshY(); this.ctx.waitUntil(this.northSnapshot().catch(()=>{})); const {planStates,...out}=this.northCache;return json(out);}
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
      return {...t,journeyId:journey.tripId,lastStationEvent:journey.lastStationEvent??null,fixedPlan:this.snap.fixedPlans?.[t.line+':'+t.trainNo]??null};
    });
    return json({raw,tracking,summary:engine.summary,sourceAt,fetchedAt,
      fusionVersion:223,cornerHealth:Object.fromEntries(CORNER_ROUTES.map(r=>[r,{sourceAt:this.cornerPages[r]?.sourceAt??null,error:this.cornerErrors[r]??null,selected:this.cornerPages[r]?.selected??null}])),
      pollIntervalMs:this.interval,updateMode:'adaptive-alarm',pollState:this.poll.mode,
      nextPollAt:this.nextDue(),lastCheckedAt:this.poll.lastAttempt,noActiveTrains,
      ageSeconds:Number.isFinite(sourceAt)?Math.max(0,(Date.now()-sourceAt)/1000):null,
      stale:noActiveTrains||!Number.isFinite(sourceAt)||Date.now()-sourceAt>45000,error:this.error});
  }
  // Single request per route per 15s; station selection replaces, rather than adds,
  // a route request. Only known route/station combinations are requested.
  async cornerFetch(route){
    if(this.cornerInflight[route])return this.cornerInflight[route];
    const now=Date.now();
    if(now<this.cornerRetry||now<(this.cornerAttempts[route]||0))return this.cornerPages[route];
    this.cornerAttempts[route]=now+ACTIVE_MS;
    this.cornerInflight[route]=(async()=>{
      const prev=this.cornerPages[route];
      const stations=prev?.stations||[];
      const targets=[...new Set((prev?.data||[]).map(t=>t.to).filter(id=>stations.includes(id)))];
      const choices=targets.length?targets:stations;
      const index=this.cornerCursor[route]||0;
      // Every fourth poll is the overview; other polls sample downstream stations.
      const selected=null; // 2.2.1: overview only; BR station pages have independent cache
      this.cornerCursor[route]=index+1;
      const url='https://web.metro.taipei/pages2026/WebCorner/'+route+(selected?'/'+selected:'');
      try{
        const parsed=await this.withNetwork(async()=>{if(Date.now()<this.cornerRetry)throw Error('WebCorner 暫停請求');const ac=new AbortController(),timer=setTimeout(()=>ac.abort(),6500);try{const r=await fetch(url,{signal:ac.signal,headers:{Accept:'text/html'},cache:'no-store'});if([429,503].includes(r.status))this.backoffCorner(r);if(!r.ok)throw Error('HTTP '+r.status);return parseCorner(await r.text(),route);}finally{clearTimeout(timer);}});
        if(parsed.sourceAt> Date.now()+5000 || Date.now()-parsed.sourceAt>120000)throw Error('WebCorner 更新時間過期');
        if(!prev || parsed.sourceAt>=prev.sourceAt)this.cornerPages[route]={...parsed,at:Date.now()};
        delete this.cornerErrors[route];
      }catch(e){
        this.cornerErrors[route]=String(e.message||e);
        if(/HTTP (429|503)/.test(this.cornerErrors[route]))this.cornerAttempts[route]=Date.now()+60000;
        else if(!selected&&route==='O1')this.cornerAttempts[route]=Date.now()+300000;
        else if(selected)this.cornerCursor[route]=Math.ceil((index+1)/4)*4;
      }
      return this.cornerPages[route];
    })().finally(()=>{delete this.cornerInflight[route];});
    return this.cornerInflight[route];
  }
  // Independent 15-second demand-driven north cache, shared by all visitors.
  async northSnapshot(){
    if(this.northInflight)return this.northInflight;
    this.northInflight=(async()=>{
      await this.loadNorth();
      if(Date.now()-this.northCache.lastAttempt<ACTIVE_MS)return this.northCache;
      this.northCache.lastAttempt=Date.now();
      return this.refreshNorth();
    })().finally(()=>{this.northInflight=null;});
    return this.northInflight;
  }
  async refreshY(){
    if(this.yInflight)return this.yInflight;
    const n=await this.loadNorth();
    if(this.yInflight)return this.yInflight;
    if(Date.now()-(this.yAttempt||0)<1000)return;
    this.yAttempt=Date.now();
    this.yInflight=this.doY(n).finally(()=>{this.yInflight=null;});
    return this.yInflight;
  }
  async doY(n){
    const get=async(url,validate)=>this.withNetwork(async()=>{
      const ac=new AbortController(),timer=setTimeout(()=>ac.abort(),7500);
      try{const r=await fetch(url,{signal:ac.signal,headers:{Accept:'application/json'},cache:'no-store'});
        if(!r.ok)throw Error('HTTP '+r.status);
        const data=await r.json();if(!validate(data))throw Error('資料格式不符');
        return {data,at:Date.now()};
      }finally{clearTimeout(timer);}
    });
    const sources=[
      ['track','https://trainstatus.ntmetro.com.tw/roadmap/circular_data.php',x=>Number(x?.code)===0&&Array.isArray(x.data)&&x.data.every(t=>t.trainSetId!=null&&[1,2].includes(+t.trainDirection)&&Number.isFinite(+t.occupiedTrackId1))],
      ['eta','https://trainstatus.ntmetro.com.tw/roadmap/circular_time.php',x=>Array.isArray(x)&&x.every(t=>typeof t.SID==='string'&&[1,2].includes(+t.PDir)&&t.seconds!=null)],
      ['feed','https://ntmetro-live-api.maichouyu.workers.dev/',x=>Array.isArray(x?.trains)]
    ];
    await Promise.all(sources.filter(([key])=>key!=='feed').map(async([key,url,validate])=>{
      if(n.retryAfter?.[key]>Date.now())return;
      try{const result=await get(url,validate);n.official[key]={at:result.at,data:key==='track'?result.data.data:result.data};delete n.errors[key];}
      catch(e){n.errors[key]=String(e.message||e);(n.retryAfter??={})[key]=Date.now()+(/HTTP (429|503)/.test(n.errors[key])?60000:5000);}
    }));
    try{const result=northPlans(n.official,n.planStates||{},Date.now(),this.env.SERVICE_DAY||'auto',!!n.roundCompletedAt);n.planStates=result.states;n.official.fixedPlans=result.live;}catch(e){n.errors.plans=String(e.message||e);}
  }
  async refreshNorth(){
    const n=this.northCache;
    const get=async(url,validate)=>this.withNetwork(async()=>{
      const ac=new AbortController(),timer=setTimeout(()=>ac.abort(),7500);
      try{const r=await fetch(url,{signal:ac.signal,headers:{Accept:'application/json'},cache:'no-store'});
        if(!r.ok)throw Error('HTTP '+r.status);
        const data=await r.json();if(!validate(data))throw Error('資料格式不符');
        return {data,at:Date.now()};
      }finally{clearTimeout(timer);}
    });
    const sources=[
      ['track','https://trainstatus.ntmetro.com.tw/roadmap/circular_data.php',x=>Number(x?.code)===0&&Array.isArray(x.data)&&x.data.every(t=>t.trainSetId!=null&&[1,2].includes(+t.trainDirection)&&Number.isFinite(+t.occupiedTrackId1))],
      ['eta','https://trainstatus.ntmetro.com.tw/roadmap/circular_time.php',x=>Array.isArray(x)&&x.every(t=>typeof t.SID==='string'&&[1,2].includes(+t.PDir)&&t.seconds!=null)],
      ['feed','https://ntmetro-live-api.maichouyu.workers.dev/',x=>Array.isArray(x?.trains)]
    ].filter(([key])=>key==='feed');
    const brTask=async()=>{
      const page=await this.cornerFetch('BR');
      if(page)n.official.br=page;
      // Station requests run in the background; overview/Y never waits for 24 pages.
      if(!this.brRound&&Date.now()>=Math.max(n.brNext||0,this.cornerRetry)){
        n.brNext=Date.now()+ACTIVE_MS;
        this.brRound=this.fetchBRStations(n,STATION_IDS).finally(()=>{this.brRound=null;});
        this.ctx.waitUntil(this.brRound.catch(e=>{n.errors.stations=String(e.message||e);}));
      }
      if(this.cornerErrors.BR)n.errors.br=this.cornerErrors.BR;
      else delete n.errors.br;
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
    await this.persistNorth(n);
    return n;
  }

  async fetchBRStations(n,stations){
    const ids=[...stations];
    n.official.brStations??={};
    let active=new Set(),stop=false;
    const job=async(id)=>this.withNetwork(async()=>{
      const launch=Math.max(Date.now(),this.stationNextStart);this.stationNextStart=launch+100;if(launch>Date.now())await new Promise(r=>setTimeout(r,launch-Date.now()));
      if(Date.now()<this.cornerRetry){stop=true;return;}
      const ac=new AbortController(),timer=setTimeout(()=>ac.abort(),3000);
      try{
        const route=id.startsWith('O5')?'O1':id.replace(/\d+$/,'');
        const r=await fetch('https://web.metro.taipei/pages2026/WebCorner/'+route+'/'+id,{signal:ac.signal,headers:{Accept:'text/html'},cache:'no-store'});
        if(r.status===429||r.status===503){stop=true;this.backoffCorner(r);throw Error('HTTP '+r.status);}
        if(!r.ok)throw Error('HTTP '+r.status);
        const p=parseCorner(await r.text(),route);
        if(p.selected!==id||Date.now()-p.sourceAt>120000||p.sourceAt>Date.now()+5000)throw Error('車站或來源時間不符');
        const old=n.official.brStations[id];
        if(!old||p.sourceAt>=old.sourceAt)n.official.brStations[id]={sourceAt:p.sourceAt,at:Date.now(),data:p.data.filter(t=>t.key&&t.eta?.station===id&&Number.isFinite(t.eta.minAt)).map(({key,direction,destination,eta})=>({key,direction,destination,eta}))};
        delete n.errors['br:'+id];
      }catch(e){n.errors['br:'+id]=String(e.message||e);}finally{clearTimeout(timer);}
    });
    // 100 ms between starts, maximum 3 concurrent station requests. Slow/limited
    // upstreams take longer; do not pile up requests or launch overlapping rounds.
    for(const id of ids){
      if(stop)break;
      while(active.size>=3)await Promise.race(active);
      if(stop)break;
      const promise=job(id).finally(()=>active.delete(promise));active.add(promise);
      await new Promise(r=>setTimeout(r,100));
    }
    await Promise.all(active);
    if(!stop)n.roundCompletedAt=Date.now();
    await this.persistNorth(n);
  }

  // One shared in-flight cycle for alarm, watchdog and all frontend clients.
  async refresh(){
    if(this.inflight)return this.inflight;
    this.inflight=this.runCycle().finally(()=>{this.inflight=null;});return this.inflight;
  }
  async runCycle(){
    if(Date.now()>=this.nextDue()){await this.loadNorth();const north=this.northSnapshot();this.ctx.waitUntil(north.catch(()=>{}));await this.doRefresh();}
    // Persistent single alarm, no setInterval and no waiting inside a DO between polls.
    // The saved poll state prevents visitors and watchdog invocations from bypassing sleep.
    let target=Math.max(this.nextDue(),Date.now()+1000),old=await this.ctx.storage.getAlarm();
    if(old==null||Math.abs(old-target)>1000)await this.ctx.storage.setAlarm(target);
  }
  async doRefresh(){
    this.poll.lastAttempt=Date.now();
    let ac=new AbortController(),timer=setTimeout(()=>ac.abort(),8000),committed=false;
    try{
      const cornerWork=this.poll.mode==='active'?Promise.all(CORNER_ROUTES.map(route=>this.cornerFetch(route))):Promise.resolve();
      let r=await this.withNetwork(async()=>{const res=await fetch(UPSTREAM_URL,{signal:ac.signal,headers:{Accept:'application/json'},cache:'no-store'});const body=await res.text();return new Response(body,{status:res.status,headers:res.headers});});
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
      await cornerWork;
      let engine=this.engine.update(raw,sourceAt,this.cornerPages),ledger=advanceLedger(this.snap?.ledger||{},engine.tracking,sourceAt);
      let fixedPlans=highPlans(engine.tracking,ledger.active,this.snap?.fixedPlans,this.northCache?.official?.brStations,sourceAt,!!this.northCache?.roundCompletedAt||this.cornerRetry>Date.now());
      let next={raw,engine,sourceAt,fetchedAt:Date.now(),cornerPages:this.cornerPages,ledger:ledger.active,fixedPlans,noActiveTrains:false,prunedDay:Math.floor((sourceAt+8*3600000)/86400000)};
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
  async fetch(request,env){let u=new URL(request.url);
    if(u.pathname.startsWith('/api/tra-admin/')){
      return env.TRA_TRACKER.get(env.TRA_TRACKER.idFromName('tra-main')).fetch(request);
    }
    if(u.pathname==='/api/tra-positions'){
      if(!['GET','POST'].includes(request.method))return new Response(null,{status:405,headers:{Allow:'GET, POST'}});
      return env.TRA_TRACKER.get(env.TRA_TRACKER.idFromName('tra-main')).fetch(request);
    }
    if(['/api/tra-snapshot','/api/tra-timetable','/api/tra-history','/api/tra-platforms'].includes(u.pathname)){if(request.method!=='GET')return new Response('Method not allowed',{status:405});return env.TRA_TRACKER.get(env.TRA_TRACKER.idFromName('tra-main')).fetch(new Request('https://internal'+u.pathname+u.search));}if(u.pathname==='/api/snapshot'||u.pathname==='/api/journeys'||u.pathname==='/api/north-snapshot'){if(request.method!=='GET')return new Response('Method not allowed',{status:405});let stub=env.TRACKER.get(env.TRACKER.idFromName('trtc-main'));return stub.fetch(new Request('https://internal'+u.pathname+u.search));}if(u.pathname.startsWith('/api/'))return new Response('Not found',{status:404});return env.ASSETS.fetch(request);},
  async scheduled(controller,env,ctx){
    if(env.TRA_TRACKER)ctx.waitUntil(env.TRA_TRACKER.get(env.TRA_TRACKER.idFromName('tra-main')).fetch(new Request('https://internal/tick')).then(r=>{if(!r.ok)throw Error('TRA tick '+r.status);}));
    // Keep existing minute Cron compatible, but only use it once each 10 min as a
    // watchdog/bootstrap if an alarm is missing. It cannot force an upstream poll.
    if(Math.floor(controller.scheduledTime/60000)%10!==0)return;
    const stub=env.TRACKER.get(env.TRACKER.idFromName('trtc-main'));
    ctx.waitUntil(stub.fetch(new Request('https://internal/internal/tick')).then(r=>{if(!r.ok)throw Error('journal tick '+r.status);}));
  }
};
