const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict'),path=require('node:path');
const html=fs.readFileSync(path.join(__dirname,'../public/index.html'),'utf8');
const start=html.indexOf('function sharedRows223('),end=html.indexOf('function planNote223(',start);
assert(start>0&&end>start);
const harness={C:{BL:['板南線','#0070aa'],BR:['文湖線','#a88'],Y:['環狀線','#fd0']},lineInk:()=> '#000',esc:v=>String(v??''),nameOf:v=>v||'—',v1HHMM:v=>Number.isFinite(v)?'13:20':'—',v1Color:()=> '#000',v1DeltaText:()=>'+1',crowdLabel:()=> '低',fmt:()=> '13:20:00'};
vm.createContext(harness);vm.runInContext(html.slice(start,end),harness);
for(const line of ['BL','BR','Y']){
 const args={line,no:'1',type:'測試',dest:'終點',speed:0,next:'B',eta:'00:32',loads:[1,2],delay:60,label:'晚1分'};
 const r=harness.sharedSummary223(args);assert(r.includes('推估速度')&&r.includes('下一站')&&r.includes('到站倒數')&&r.includes('0.0 km/h')&&r.includes('class="car"'));
 assert(harness.sharedMini223({...args,position:'A'}).includes('v1OpenDetail'));
 const tl=harness.sharedTimeline223(line,['A','B','C'],[{dep:1},{arr:2,dep:2},{arr:3}],1,new Map(),'固定');
 assert.equal((tl.match(/class="v1TripRow/g)||[]).length,3);assert(tl.includes('v1TripMarker'));
}
assert(html.includes('sharedDetail223(html,v1Timeline(t,p,now)'));assert(html.includes('sharedDetail223(html,sharedTimeline223(t.line'));
console.log('PASS common markup: 3 route types, metric labels, crowd cells, mini, timetable marker, arrival/departure');
