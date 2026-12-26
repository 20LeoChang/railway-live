import {DurableObject} from 'cloudflare:workers';
import {Network,normalizeTimetable,dateKey,DAY,timestamp,stationID,chooseService,timeAt} from '../public/tra-beta/routing.mjs';
import {PositionStream} from './tra-stream.mjs';
import {traAdmin,canEditRun} from './tra-admin.mjs';
import {ingest} from './tra-ingest.mjs';
const API='https://tdx.transportdata.tw/api/basic/v3/Rail/TRA/';
const headers={'Cache-Control':'no-store','Content-Type':'application/json; charset=utf-8'};
const response=(body,status=200)=>Response.json(body,{headers,status});
async function loadLive(storage){const entries=await storage.list({prefix:'livebatch:'});return Object.fromEntries([...entries.values()].flat().map(r=>[r.key,r]));}
async function saveLive(storage,trains){
 const old=await storage.list({prefix:'livebatch:'});let chunks=[],chunk=[],size=0;
 for(const r of Object.values(trains)){
  const n=new TextEncoder().encode(JSON.stringify(r)).length+4;
  if(size+n>80000&&chunk.length){chunks.push(chunk);chunk=[];size=0;}
  chunk.push(r);size+=n;
 }
 if(chunk.length)chunks.push(chunk);
 for(let i=0;i<chunks.length;i++)await storage.put('livebatch:'+i,chunks[i]);
 for(const k of old.keys())if(Number(k.split(':')[1])>=chunks.length)await storage.delete(k);
}
async function fetchJSON(url,token,init={}){
 const r=await fetch(url,{...init,headers:{...(init.headers||{}),...(token?{Authorization:'Bearer '+token}:{})},signal:AbortSignal.timeout(18000)});
 if(!r.ok)throw Error('TDX HTTP '+r.status);return r.json();
}
export class TraCache extends DurableObject{
 constructor(ctx,env){super(ctx,env);this.ctx=ctx;this.env=env;this.inflight=null;this.platforms={at:0,body:null,work:null};this.positions=new PositionStream();}
 async token(){
  const old=await this.ctx.storage.get('token');if(old?.expires>Date.now()+60000)return old.value;
  if(!this.env.TDX_CLIENT_ID||!this.env.TDX_CLIENT_SECRET)throw Error('TDX credentials not configured');
  const j=await fetchJSON('https://tdx.transportdata.tw/auth/realms/TDXConnect/protocol/openid-connect/token',null,{method:'POST',body:new URLSearchParams({grant_type:'client_credentials',client_id:this.env.TDX_CLIENT_ID,client_secret:this.env.TDX_CLIENT_SECRET})});
  if(!j.access_token)throw Error('Invalid token response');
  await this.ctx.storage.put('token',{value:j.access_token,expires:Date.now()+Number(j.expires_in||300)*1000});return j.access_token;
 }
 // Platforms by station and train number, fetched only while someone has a station board open.
 async loadPlatforms(){
  const cache=this.platforms;
  if(!cache.work&&Date.now()-cache.at>=55000){
   cache.at=Date.now();
   cache.work=(async()=>{
    const raw=await fetchJSON(API+'StationLiveBoard?%24format=JSON',await this.token()),platforms={};
    for(const row of raw.StationLiveBoards??[]){
     const platform=String(row.Platform??'').trim();
     if(platform)(platforms[stationID(row.StationID)]??={})[String(row.TrainNo)]=platform;
    }
    cache.body={fetchedAt:cache.at,platforms};
   })().finally(()=>{cache.work=null;});
  }
  try{await cache.work;}catch(e){if(!cache.body)return response({error:String(e.message||e)},502);}
  return cache.body&&Date.now()-cache.body.fetchedAt<300000?response(cache.body):response({error:'Platforms unavailable'},502);
 }
 async getSchedules(day,yesterday,storage,overrides){
  const rows=[];
  for(const date of [day,yesterday]){
   const schedules=await storage.list({prefix:'ttrow:'+date+':'});
   for(const [key,schedule] of schedules){
    const override=overrides.get('override:'+key.slice('ttrow:'.length));
    rows.push(override?{...schedule,override}:schedule);
   }
  }
  return rows;
 }
 async tick(){
  const now=Date.now(),meta=await this.ctx.storage.get('meta');
  if(meta?.attempt&&now-meta.attempt<50000)return;
  await this.ctx.storage.put('meta',{...meta,attempt:now});
  try{
   const token=await this.token(),day=dateKey(now),yesterday=dateKey(now-DAY);
   const schedules=[],updates=[];
   for(const d of [day,yesterday]){
    const m=await this.ctx.storage.get('ttmeta:'+d);
    if(!m||now-m.at>6*3600000){
     let data,source='daily';
     try{data=normalizeTimetable(await fetchJSON(API+'DailyTrainTimetable/TrainDate/'+d+'?%24format=JSON',token),d);}
     catch(e){if(m){schedules.push(...(await this.ctx.storage.list({prefix:'ttrow:'+d+':'})).values());continue;}
      const raw=await fetchJSON(API+'GeneralTrainTimetable?%24format=JSON',token),rows=Array.isArray(raw)?raw:raw.TrainTimetables||raw.GeneralTrainTimetables||[];
      const dow=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'][new Date(d+'T12:00:00Z').getUTCDay()];
      data=normalizeTimetable(rows.filter(r=>!r.ServiceDay||!!Number(r.ServiceDay[dow])),d);source='general';
     }
     updates.push({day:d,data,source});
     schedules.push(...Object.values(data));
    }else schedules.push(...(await this.ctx.storage.list({prefix:'ttrow:'+d+':'})).values());
   }
   const raw=await fetchJSON(API+'TrainLiveBoard?%24format=JSON',token);
   const prev={sourceAt:meta?.sourceAt,trains:await loadLive(this.ctx.storage)};
   const next=ingest(prev,raw,schedules,now);
   if(next===prev)return;
   await this.ctx.storage.transaction(async storage=>{
    for(const update of updates){
     const prefix='ttrow:'+update.day+':';
     const existing=await storage.list({prefix});
     for(const [key] of existing)if(!update.data[key.slice(prefix.length)])await storage.delete(key);
     for(const [no,schedule] of Object.entries(update.data))await storage.put(prefix+no,schedule);
     await storage.put('ttmeta:'+update.day,{at:now,source:update.source});
    }
    await saveLive(storage,next.trains);
    await storage.put('meta',{attempt:now,sourceAt:next.sourceAt,fetchedAt:now});
   });
   for(const [key] of await this.ctx.storage.list({prefix:'override:'})){
    if(key.split(':')[1]<dateKey(Date.now()-DAY))await this.ctx.storage.delete(key);
   }
   // Retain current and previous service day only.
   for(const prefix of ['ttrow:','ttmeta:'])for(const [key] of await this.ctx.storage.list({prefix})){if(![day,yesterday].includes(key.split(':')[1]))await this.ctx.storage.delete(key);}
  }catch(e){
   const latest=await this.ctx.storage.get('meta');
   await this.ctx.storage.put('meta',{...latest,attempt:now,error:String(e.message||e)});
   throw e;
  }
 }
 async fetch(request){
  const url=new URL(request.url),p=url.pathname;
  if(p.startsWith('/api/tra-admin/'))return traAdmin(request,this.ctx.storage,this.env,loadLive);
  if(p==='/api/tra-positions')return request.method==='POST'?this.positions.publish(request,this.env.TRA_POSITION_TOKEN):this.positions.subscribe();
  if(p==='/api/tra-platforms')return this.loadPlatforms();
  if(p==='/tick'){if(!this.inflight)this.inflight=this.tick().finally(()=>{this.inflight=null;});try{await this.inflight;return response({ok:true});}catch{return response({ok:false},502);}}
  return this.ctx.storage.transaction(async storage=>{
   const meta=await storage.get('meta');
   if(!meta?.fetchedAt)return response({error:meta?.error||'Waiting for minute cron; configure TDX secrets'},503);
   const now=Date.now(),day=dateKey(now),yesterday=dateKey(now-DAY);
   const m1=await storage.get('ttmeta:'+day),m2=await storage.get('ttmeta:'+yesterday);

   const revision=await storage.get('admin:revision')??0;
   const overrides=p==='/api/tra-timetable'?await storage.list({prefix:'override:'+day+':'}):new Map();
   const overnight=await storage.list({prefix:'override:'+yesterday+':'});
   const live=overnight.size?await loadLive(storage):null, activeOvernight=[];
   for(const [key,override] of overnight){
    const run=key.slice('override:'.length);
    const schedule=await storage.get('ttrow:'+run);
    if(schedule&&canEditRun(schedule,now,live[run])){
     activeOvernight.push(run);
     overrides.set(key,override);
    }
   }
   const scheduleRevision=day+':'+m1?.at+':'+m2?.at+':'+revision+':'+activeOvernight.sort().join(',');

   if(p==='/api/tra-history'){
    const key=url.searchParams.get('key');
    if(!/^\d{4}-\d{2}-\d{2}:[A-Za-z0-9]+$/.test(key??''))return response({error:'Invalid train key'},400);
    const train=(await loadLive(storage))[key];
    return response({history:(train?.history??[]).map(({id,index,time,reportedDelay})=>({id,index,time,reportedDelay}))});
   }
   if(p==='/api/tra-timetable')return response({scheduleRevision,schedules:await this.getSchedules(day,yesterday,storage,overrides)});
   if(p==='/api/tra-snapshot')return response({...meta,scheduleRevision,trains:Object.values(live??await loadLive(storage)).map(r=>({...r,history:r.history.slice(-12)}))});
   return response({error:'Not found'},404);
  });
 }
}
