'use strict';
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const html=fs.readFileSync(path.join(__dirname,'../public/index.html'),'utf8');
function span(start,end){const a=html.indexOf(start);assert.ok(a>=0,start);const b=html.indexOf(end,a+start.length);assert.ok(b>a,end);return html.slice(a,b);}
const code=[
 span('function motionRate222(','function advanceDisplay('),
 span('function circularSample(','function circularSourceState('),
 span('function smoothCaps221(','brPosition = function'),
 span('const motionErrors222=','function sweepFallback('),
 span('function compute(t, now) {','function visible()'),
 span('function frame(t){','\ninitMap();')
].join('\n');
const state=new Map();
const harness={
 console:{warn(){}},regionalTracks22:state,
 fallbackAxis:()=>12,nameOf:x=>x,fallbackEta:()=>null,fallbackLabel:()=> '外推',
 samplePhase:()=>({p:{a:'A',b:'B',remaining:40,run:100,state:'運行'},ll:[121,25],hasMotion:true,baseSpeed:60,modelTime:100,limit:80,mass:100,progress:.4}),
 ensureFallback(){throw new Error('unexpected fallback construction')},computeLive(){throw new Error('unexpected live path')},
 document:{hidden:false},mode:'live',lastWallFrame:Date.now(),lastDraw:0,lastDetail:0,
 resumeLive(){},clock:()=>0,sweepFallback(){},draw(){throw Error('test draw failure')},
 renderDetail(){harness.detailCount++},renderPlatform(){harness.platformCount++},
 requestAnimationFrame(){harness.frameCount++},detailCount:0,platformCount:0,frameCount:0
};
vm.createContext(harness); vm.runInContext(code,harness);
const run=s=>vm.runInContext(s,harness);
harness.rawAxis=(t,at)=>t.x+(at-t._time)/1000;
const snapped=run("(()=>{let t={x:20,_time:1000,_pending:{},_massLock:{}};carryDisplay({},t,2000);return t})()");
assert.equal(snapped._display.x,21);assert.equal(snapped._display.rate,1);assert.equal(snapped._pending,undefined);
const fb=run("compute({_time:0,_fallback:{end:100000},route:{ids:['A','B']}},50000)");
assert.equal(fb.speed,60,'fallback cannot reference unrelated live state');
assert.equal(run('motionRate222(60,50,1.08,80)'),1.08);
assert.equal(run('motionRate222(60,50,1.08,60)'),1);
assert.equal(run('motionRate222(60,20,1.08,80)'),1);
assert.ok(run('motionRate222(30,50,1.08,80)')<1.08);
assert.equal(run('motionRate222(60,50,0.5,80)'),.85);
assert.equal(run('motionRate222(60,50,NaN,80)'),1);
const prof={points:[[0,25,121],[200,25,121.002],[600,25,121.006],[1000,25,121.01],[1200,25,121.012]],speed:[0,15,15,15,0],times:[0,20,50,80,100],length:1200,runtime:100,caps:[22,22,22,22,22]};
harness.prof=prof;
const large=run('regionalSample222({profile:prof,elapsed:30,rate:1.08})');
assert.ok(Math.abs(large.speed-58.32)<1e-7);
run("regionalStation22('r','A','UP',1000000,1000000)");
let p=run("regionalElapsed22('r','A','B','UP',1015000,1015000,prof,40)");
assert.equal(p.elapsed,0,'departure midpoint');
p=run("regionalElapsed22('r','A','B','UP',1030000,1030000,prof,70)");
assert.equal(Math.round(p.elapsed),15,'fresh packet preserves motion');
p=run("regionalElapsed22('r','A','B','UP',1040000,1040000,prof,20)");
assert.equal(Math.round(p.elapsed),25,'fresh packet cannot snap backward');
assert.equal(p.rate,1);
const approach=run("regionalStation22('r','B','UP',1045000,1045000)");
assert.equal(approach,null,'station packet snaps to station');
p=run("regionalElapsed22('r','B','C','UP',1060000,1060000,prof,55)");
assert.equal(p.from,'B');assert.equal(p.elapsed,0);
run("regionalElapsed22('gap','A','B','UP',2000000,2000000,prof,10)");
const resumed=run("regionalElapsed22('gap','A','B','UP',2060000,2060000,prof,70)");
const after=run("regionalElapsed22('gap','A','B','UP',2060000,2060100,prof,70)");
assert.ok(after.elapsed-resumed.elapsed<=.11,'no retroactive movement after stale period');
const caps=run("smoothCaps221([0,50,100,150,200,250],[20,10,20,20,10,20])");
assert.ok(caps[2]<=10&&caps[3]<=10,'merge short gap between restrictive bends');
run('frame(1000)');
assert.equal(harness.frameCount,1,'frame always reschedules');
assert.equal(harness.detailCount,1,'draw error does not block details');
assert.equal(harness.platformCount,1,'draw error does not block platform');
console.log('PASS: fallback speed, continuous forward/backward observation handling, station snap, adjacent transfer, stale resume, curve smoothing, frame isolation');

let br=run("brElapsed226('br','A','B','UP',3000000,3000000,prof,0,null,null,1)");
assert.equal(br.elapsed,0);
br=run("brElapsed226('br','A','B','UP',3015000,3015000,prof,0,null,null,1)");
assert.equal(Math.round(br.elapsed),15);
br=run("brElapsed226('br','A','B','UP',3015000,3015000,prof,40,'eta1',null,1)");
assert.equal(Math.round(br.elapsed),15);
br=run("brElapsed226('br','A','B','UP',3030000,3030000,prof,25,'eta1',null,1)");
assert.ok(br.elapsed>=29.99&&br.elapsed<=32.3);
console.log('PASS BR departure zero, continuous updates, fresh ETA bounded correction, duplicate ETA does not reset');

let a=run('acceptCountdown226(null,60,100000,100000)');harness.a=a;
for(const ts of [115000,130000]){harness.ts=ts;harness.a=run('acceptCountdown226(a,60,ts,ts)');assert.equal(harness.a.at,160000);}
harness.a=run('acceptCountdown226(a,15,145000,145000)');assert.equal(harness.a.at,160000);
harness.a=run('acceptCountdown226(a,6,155000,155000)');assert.equal(harness.a.at,160000);
harness.a=run('acceptCountdown226(a,40,156000,156000)');assert.equal(harness.a.at,160000);
harness.a=run('acceptCountdown226(a,25,171000,171000)');assert.equal(harness.a.at,196000);
console.log('PASS repeated 60s, 15s recovery, 1s deadband, large change confirmation');
run("regionalElapsed22('late','A','B','UP',4000000,4000000,prof,30)");
const late=run("regionalStation22('late','A','UP',4001000,4001000)");
assert.ok(late&&late.speed>0,'old departure station does not reset running train');
assert.equal(run('motionRate222(60,50,1.5,80)'),1.15);
console.log('PASS old station packet, 15 percent limit');
// A paused page must not keep the time it missed as a permanent delay (BL217, 2026-12-31).
harness.phase=()=>({a:'A',b:'B'});harness.advanceDisplay=(t,now)=>({...t._display,x:t._display.x+(Math.min(now,t._time+45000)-t._display.last)/1000});
const carry=(display,oldTime,time,x,rebase)=>{harness.args={display,oldTime,time,x,rebase};return run("(()=>{const r={name:'r',ids:['A','B'],arr:[0,1000]},o=args,old={route:r,_time:o.oldTime,observations:[],_display:o.display},t={route:r,_time:o.time,x:o.x,observations:[]};carryDisplay(old,t,o.time,o.rebase);return t._display})()");};
assert.equal(carry({x:100,last:0,rate:1},0,180000,280,false).x,280,'missed three minutes realigns');
assert.equal(carry({x:100,last:0,rate:1},0,15000,200,true).x,200,'resume realigns');
const steady=carry({x:100,last:0,rate:1},0,15000,120,false);
assert.equal(steady.x,115,'small error stays continuous');assert.ok(steady.rate>1);
const first=carry({x:100,last:0,rate:1},0,15000,175,false);
assert.equal(first.x,115,'one odd packet does not jump');
assert.equal(carry(first,15000,30000,190,false).x,190,'second late packet realigns');
const ahead=carry({x:100,last:0,rate:1,off:-1,votes:5},0,15000,60,false);
assert.equal(ahead.x,115,'moderate lead never jumps backward');
console.log('PASS paused page realigns, isolated packets stay continuous');
