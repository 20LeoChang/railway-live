import fs from 'node:fs';
import {Network,dateStart} from '../public/tra-beta/routing.mjs';
import {Ensemble,PERCENTILES,N} from '../public/tra-beta/particle.mjs';
const args=process.argv.slice(2);if(!args.length){console.error('Usage: node tools/simulate.mjs schedule.json output-dir [--positions]');process.exit(2);}
const schedule=JSON.parse(fs.readFileSync(args[0])),out=args[1]||'simulation-output';fs.mkdirSync(out,{recursive:true});
const net=new Network(JSON.parse(fs.readFileSync(new URL('../public/tra-beta/network.json',import.meta.url)))),route=net.route(schedule),base=dateStart(schedule.day)/1000,begin=base+schedule.stops[0].dep,end=base+schedule.stops.at(-1).arr+3600;
const engine=new Ensemble(route,0,{id:route.visits[0].id,index:0,stop:true,time:begin*1000},0,schedule.type,begin,{collect:true});
const initialDepartures=Array.from(engine.state.release);
const track=args.includes('--positions')?fs.openSync(out+'/positions.csv','w'):null;
if(track!==null)fs.writeSync(track,'timestamp,particle,chainage_m,speed_kmh,phase\n');
for(let t=begin;t<=end;t++){
 engine.advance(t);
 if(track!==null){let buf='';for(let i=0;i<N;i++)buf+=[new Date(t*1000).toISOString(),i+1,engine.state.x[i].toFixed(2),(engine.state.v[i]*3.6).toFixed(2),engine.state.phase[i]].join(',')+'\n';fs.writeSync(track,buf);}
 if(engine.state.next.every(n=>n>=engine.p.stops.length))break;
}
if(track!==null)fs.closeSync(track);
const fmt=t=>Number.isFinite(t)?new Date(t*1000).toLocaleTimeString('en-GB',{hour12:false,timeZone:'Asia/Taipei'}):'';
let csv='station,occurrence,'+PERCENTILES.map(p=>'P'+p).join(',')+',valid\n',raw='station,occurrence,'+Array.from({length:N},(_,i)=>'particle_'+(i+1)).join(',')+'\n';
for(const v of route.visits){const c=engine.crossings.get(v.index),values=c?Array.from(c):v.index===0?initialDepartures:[];const sorted=values.filter(Number.isFinite).sort((a,b)=>a-b);csv+=[net.stations[v.id]?.name||v.id,v.index,...PERCENTILES.map(p=>fmt(sorted[Math.max(0,Math.ceil(sorted.length*p/100)-1)])),sorted.length].join(',')+'\n';raw+=[net.stations[v.id]?.name||v.id,v.index,...Array.from({length:N},(_,i)=>fmt(values[i]))].join(',')+'\n';}
fs.writeFileSync(out+'/percentiles.csv',csv);fs.writeFileSync(out+'/particles.csv',raw);console.log({routeLength:route.length,finished:engine.state.next.filter(n=>n>=engine.p.stops.length).length,violations:engine.state.violations.reduce((a,b)=>a+b,0),result:engine.result()});
