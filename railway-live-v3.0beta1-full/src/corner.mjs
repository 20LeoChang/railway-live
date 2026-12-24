// WebCorner is a public passenger information display, not live signaling.
export const CORNER_ROUTES = ['BR','BL','R','G','O','O1'];
const attr = (tag, name) => new RegExp('\\b'+name+'=["\']([^"\']*)["\']','i').exec(tag)?.[1] || '';
const classes = tag => attr(tag,'class').split(/\s+/);
export const consistKey = value => {
    const parts=String(value||'').split(/[/,]/).map(Number);
    return parts.length===2 && parts.every(n=>Number.isInteger(n)&&n>0) ? parts.sort((a,b)=>a-b).join('/') : null;
};
function etaRange(value, sourceAt) {
    const m=/^(\*?)\s*(\d{1,2}):(\d{2})$/.exec(value);
    if(!m || +m[2]>23 || +m[3]>59)return null;
    const midnight=Math.floor((sourceAt+8*3600000)/86400000)*86400000-8*3600000;
    let at=midnight+(+m[2]*60 + +m[3])*60000;
    if(at<sourceAt-12*3600000)at+=86400000;
    if(at>sourceAt+12*3600000)at-=86400000;
    // Unknown rounding convention: allow ±60s, not an exact seconds observation.
    return {text:m[2].padStart(2,'0')+':'+m[3], starred:!!m[1], minAt:at-60000,maxAt:at+60000};
}
export function parseCorner(html, route) {
    const line=route==='O1'?'O':route;
    const stampText= /id=["']lblData["'][^>]*>([^<]+)/i.exec(html)?.[1];
    const m=/(\d{4})\/(\d{1,2})\/(\d{1,2})\s*(上午|下午)\s*(\d{1,2}):(\d{2}):(\d{2})/.exec(stampText||'');
    if(!m)throw Error('WebCorner 缺少更新時間');
    const sourceAt=Date.UTC(+m[1],+m[2]-1,+m[3],(+m[5]%12)+(m[4]==='下午'?12:0)-8,+m[6],+m[7]);
    const stations=[];let selected=null;
    for(const match of html.matchAll(/<div\b[^>]*data-stationbox=["'][^"']+["'][^>]*>/gi)){
        const tag=match[0],id=attr(tag,'data-stationbox').split('-').at(-1);
        if(!classes(tag).includes('station__box')||!id.startsWith(line))continue;
        stations.push(id);
        if(classes(tag).includes('active'))selected=id;
    }
    const slots=[...html.matchAll(/id=["']Ypointbox(\d+)["']/gi)];
    const standard=slots.length===2*stations.length-1;
    const branch=line==='O'&&slots.length===2*stations.length+1;
    if(route==='O1'&&!stations.some(id=>/^O5[0-4]$/.test(id)))throw Error('O1 蘆洲支線未確認');
    if(stations.length<2||new Set(stations).size!==stations.length||(!standard&&!branch)||slots.some((m,i)=>+m[1]!==i+1))throw Error('WebCorner 車站區段格式不符');
    // O branch: two extra slots are likely associated with the junction.
    // Outside the junction this is a provisional geometry, accepted only with seconds corroboration.
    const slotPosition=(slot,direction)=>{
        const junction=stations.indexOf('O12');
        let n=slot,estimated=false;
        if(branch){
            if(junction<1||slot>=junction*2&&slot<=junction*2+4)return {from:null,to:null,estimated:true};
            if(slot>junction*2+4)n-=2;
            estimated=slot!==1&&slot!==slots.length;
        }
        const i=Math.floor((n-1)/2);
        if(n%2)return {from:stations[i],to:null,estimated};
        return direction==='UP'?{from:stations[i+1],to:stations[i],estimated}:{from:stations[i],to:stations[i+1],estimated};
    };
    const data=[];
    for(let i=0;i<slots.length;i++){
        const slot=+slots[i][1],section=html.slice(slots[i].index,slots[i+1]?.index??html.length);
        const entries=[...section.matchAll(/<div\b[^>]*data-cartweight=["'][^"']*["'][^>]*>/gi)];
        for(let j=0;j<entries.length;j++){
            const e=entries[j],tag=e[0],c=classes(tag);
            if(!c.includes('train__item')||!c.includes('show'))continue;
            const a=/^(BR|BL|R|G|O1|O2|O)-(up|down)-(.*)$/i.exec(attr(tag,'data-cartweight'));
            if(!a||a[1].toUpperCase().replace(/^O[12]$/,'O')!==line)continue;
            const direction=a[2].toUpperCase(),body=section.slice(e.index,entries[j+1]?.index??section.length);
            const dest=/<div\s+class=["']cart__dest["'][^>]*>\s*<img\b[^>]*>/i.exec(body)?.[0]||'';
            const destination=attr(dest,'alt').replace(/^[A-Z0-9]+-/,'').replace(/站$/,'');
            const time=/<div\s+class=["']traintime[^"']*\bshow\b[^"']*["'][^>]*>\s*<span>([^<]*)<\/span>/i.exec(body)?.[1]?.trim()||null;
            data.push({line,route,consist:a[3],key:consistKey(a[3]),direction,slot,...slotPosition(slot,direction),destination,special:attr(tag,'data-special'),eta:selected&&time?{station:selected,text:time,...etaRange(time,sourceAt)}:null});
        }
    }
    return {route,line,stations,selected,data,sourceAt,layout:standard?'standard':'branch-unverified'};
}
export function cornerUnique(pages, sourceAt) {
    const groups=new Map();
    for(const p of Object.values(pages||{})){
        if(!Number.isFinite(p?.sourceAt)||Math.abs(p.sourceAt-sourceAt)>45000)continue;
        for(const t of p.data||[]){
            if(!t.key)continue;
            const key=t.line+':'+t.key, list=groups.get(key)||[];
            list.push({...t,sourceAt:p.sourceAt});groups.set(key,list);
        }
    }
    const out=[];
    for(const list of groups.values()){
        list.sort((a,b)=>b.sourceAt-a.sourceAt);
        const t=list[0],near=list.filter(x=>t.sourceAt-x.sourceAt<=15000);
        if(near.some(x=>x.direction!==t.direction||(x.destination&&t.destination&&x.destination!==t.destination)))continue;
        // Do not merge conflicting branch position reports.
        if(near.some(x=>x.from&&t.from&&(x.from!==t.from||x.to!==t.to)))continue;
        out.push({...t,eta:t.eta||near.find(x=>x.eta)?.eta||null});
    }
    return out;
}
