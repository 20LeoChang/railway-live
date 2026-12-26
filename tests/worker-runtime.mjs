import {Worker} from 'node:worker_threads';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {dateKey,dateStart} from '../public/tra-beta/routing.mjs';
const worker=new Worker(new URL('../tools/tra-thread.mjs',import.meta.url));
const now=Date.now(),day=dateKey(now),sec=Math.floor((now-dateStart(day))/1000),key=day+':129';
const feed={sourceAt:now,fetchedAt:now,trains:[{history:[{id:'1000',index:0,time:now-240000}],key,no:'129',type:'1108',day,delay:0,lastSeen:now,sourceAt:now,current:{id:'1010',index:1,time:now,stop:false,section:0}}]};
worker.postMessage({kind:'network',data:JSON.parse(fs.readFileSync(new URL('../public/tra-beta/network.json',import.meta.url)))});
worker.postMessage({kind:'timetable',schedules:[{day,no:'129',type:'1108',name:'自強',stops:[{id:'1000',arr:sec-300,dep:sec-300},{id:'1020',arr:sec+300,dep:sec+360}]},
 {day,no:'9002',type:'1131',name:'區間',stops:[{id:'1000',arr:sec-3000,dep:sec-3000},{id:'1010',arr:sec-2000,dep:sec-1900},{id:'1020',arr:sec+3000,dep:sec+3000}]},
 {day,no:'9001',type:'1131',name:'區間',stops:[{id:'1000',arr:sec+30,dep:sec+30},{id:'1020',arr:sec+630,dep:sec+630}]}]});
worker.postMessage({kind:'feed',data:feed});
let positions=0;
await new Promise((resolve,reject)=>{
 const timer=setTimeout(()=>reject(Error('Worker runtime timeout')),20000);
 worker.on('error',reject);worker.on('message',m=>{
  if(m.kind==='error')reject(Error(m.error));
  if(m.kind==='positions'&&m.positions.length){const p=m.positions.find(p=>p.no==='129'),waiting=m.positions.find(p=>p.no==='9001');if(!p||!waiting)return;assert.deepEqual(m.cancelled,[day+':9002']);assert(!m.positions.some(p=>p.no==='9002'));assert.equal(waiting.from,'1000');assert.equal(waiting.to,null);assert.equal(waiting.speed,0);assert.equal(waiting.anchor,null);assert.equal(waiting.delayKnown,false);assert.equal(p.validParticles,256);assert(p.ll.every(Number.isFinite));positions++;
   if(positions===1)worker.postMessage({kind:'debug',key});
  }
  if(m.kind==='debug'){assert.equal(m.particles.length,256);clearTimeout(timer);resolve();}
 });
});
await worker.terminate();
console.log('PASS actual worker-thread runtime: 256 typed-array particles, feed + timetable, position, debug export');
