// Places Taiwan Railway's 53 AC neutral sections on the network and writes public/tra-beta/neutral.mjs.
// Kilometres from Taipei come from the table supplied by the project owner (Chinese Wikipedia, 2026-12-28).
// Where a kilometre contradicts the table's own description, or is missing, the description wins.
import fs from 'node:fs';
const file=new URL('../public/tra-beta/network.json',import.meta.url),net=JSON.parse(fs.readFileSync(file));
const id=Object.fromEntries(Object.values(net.stations).map(s=>[s.name,s.id])),name=i=>net.stations[i].name;
const next={};for(const e of Object.values(net.edges)){(next[e.a]??=[]).push([e.b,e.length]);(next[e.b]??=[]).push([e.a,e.length]);}
function path(from,via,to){
 const out=[from];let km=0;const cum=[0];
 for(const target of [...via,to]){
  const d={[out.at(-1)]:0},prev={},queue=[out.at(-1)],used=new Set(out.slice(0,-1));
  while(queue.length){queue.sort((a,b)=>d[a]-d[b]);const u=queue.shift();if(u===target)break;for(const [v,l] of next[u])if(!used.has(v)&&!(d[v]<=d[u]+l)){d[v]=d[u]+l;prev[v]=u;queue.push(v);}}
  const part=[];for(let u=target;u!==out.at(-1);u=prev[u])part.unshift(u);
  const base=cum.at(-1);for(const u of part){out.push(u);cum.push(base+d[u]);}
 }
 return {ids:out,cum};
}
const go=(...names)=>{const ids=names.map(n=>{if(!id[n])throw Error(n);return id[n];});return path(ids[0],ids.slice(1,-1),ids.at(-1));};
const east=go('臺北','松山','知本'),mountain=go('臺北','萬華','苗栗','臺中','彰化','枋寮'),sea=go('臺北','萬華','後龍','追分');
const list=[];
const add=(label,a,b,metres,estimated)=>{if(!next[a].some(([v])=>v===b))throw Error('no edge '+name(a)+'-'+name(b));list.push([label,a,b,Math.round(metres),...(estimated?[1]:[])]);};
const at=(label,line,km)=>{const x=km*1000,i=line.cum.findIndex(c=>c>x)-1;add(label,line.ids[i],line.ids[i+1],x-line.cum[i]);};
// A distance from a station towards its neighbour.
const beside=(label,station,towards,metres)=>add(label,id[station],id[towards],metres,true);
for(const [label,km] of [['松山',3.5],['南港',12.2],['四腳亭',28.3],['雙溪',49],['大溪',67.3],['礁溪',87.6],['羅東',103.5],['蘇澳',118.7],['武塔',138.4],['和平',156.6],['崇德',175.2],['壽豐',212.7],['光復',235.3],['瑞穗',255.7],['玉里',276.6],['鹿野',332.9]])at(label,east,km);
for(const [label,km] of [['樹林',11.7],['桃園',26.8],['內壢',33.7],['富岡',54.2],['新竹',73.5],['竹南',98.2],['苗栗',110.1],['三義',130],['台中',168.6],['彰化',183.3],['田中',207.1],['石榴',228.8],['大林',247],['嘉義',265.8],['新營',284.8],['善化',304.8],['台南',326.8],['岡山',350.2],['竹田',404.7],['潮州',411.3]])at(label,mountain,km);
for(const [label,km] of [['竹南（海線）',98.2],['後龍',113.9],['通霄',134.1],['甲南',157.7]])at(label,sea,km);
const before=(line,station)=>name(line.ids[line.ids.indexOf(id[station])-1]),after=(line,station)=>name(line.ids[line.ids.indexOf(id[station])+1]);
beside('台東','康樂','知本',1000);
beside('花蓮','花蓮',before(east,'花蓮'),1000);
beside('東竹','東竹',after(east,'東竹'),3000);
beside('關山','關山',before(east,'關山'),1000);
beside('豐原','豐原',before(mountain,'豐原'),1000);
beside('大肚','大肚',before(sea,'大肚'),1000);
beside('九曲堂','九曲堂',before(mountain,'九曲堂'),1000);
beside('高雄','鼓山','三塊厝',1000);
beside('追分','追分','成功',1000);
beside('枋寮','枋寮','東海',1000);
beside('內獅','內獅','加祿',1000);
beside('菩安','菩安號誌','古莊',300);
beside('大武','大武','瀧溪',1500);
beside('香蘭','太麻里','金崙',3500);
if(process.argv.includes('--print'))for(const [label,a,b,m,est] of list){const l=next[a].find(([v])=>v===b)[1];console.log(label,name(a)+'→'+name(b),(m/1000).toFixed(1)+'/'+(l/1000).toFixed(1),est?'推估':'');}
fs.writeFileSync(new URL('../public/tra-beta/neutral.mjs',import.meta.url),`// Built by tools/build-neutral.mjs. [name, station, neighbour, metres from the station towards it, 1 = estimated]
export const NEUTRAL=${JSON.stringify(list).replaceAll('],[','],\n [')};
// Metres without power besides the train's own length: 30 m of approach and the 5.162 m section.
export const DEAD=30+5.162;
`);
console.log(list.length);
