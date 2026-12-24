import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
// Test the actual worker scheduler with mocked network and DO, without real upstream calls.
const source=(await fs.readFile(new URL('../src/worker.mjs',import.meta.url),'utf8')).replace("import { DurableObject } from 'cloudflare:workers';","class DurableObject {}");
const u=new URL('../src/.worker-test.mjs',import.meta.url);
await fs.writeFile(u,source);
try{
 const {MetroTracker}=await import(u.href);
 const obj=Object.create(MetroTracker.prototype);Object.assign(obj,{netActive:0,netQueue:[],stationNextStart:0,cornerRetry:0,persistNorth:async()=>{},northCache:{}});
 let max=0,active=0;
 await Promise.all(Array.from({length:12},()=>obj.withNetwork(async()=>{active++;max=Math.max(max,active);await new Promise(r=>setTimeout(r,5));active--;})));
 assert.equal(max,6);assert.equal(obj.netActive,0);
 const previous=globalThis.fetch,starts=[];
 globalThis.fetch=async()=>{starts.push(Date.now());return new Response(null,{status:starts.length===2?429:500,headers:{'Retry-After':'60'}});};
 const n={official:{},errors:{}};obj.northCache=n;
 await obj.fetchBRStations(n,['BR01','BR02','BR03','BR04','BR05']);
 globalThis.fetch=previous;
 assert.equal(starts.length,2);assert(starts[1]-starts[0]>=90);assert(obj.cornerRetry>=Date.now()+59000);
 assert(!n.roundCompletedAt);
 console.log('PASS shared six slots, 100 ms stagger, 429 global stop, 60s retry, no stale completion');
}finally{await fs.unlink(u);}
