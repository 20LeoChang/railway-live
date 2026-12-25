"""Append branch lines to network.json from one OSM extract. The main-line edges stay untouched.
Offline display only; not operational railway data."""
import csv,heapq,json,math,sys
from collections import defaultdict
from pathlib import Path
import numpy as np
from scipy.ndimage import gaussian_filter1d
BASE=Path(sys.argv[1]);OUT=Path(__file__).resolve().parents[1]/'public/tra-beta'
LINES={
 'neiwan':['1190','1191','1192','1193','1201','1202','1203','1204','1205','1206','1207','1208'],
 'liujia':['1193','1194'],
 'jiji':['3430','3431','3432','3433','3434','3435','3436'],
 'shalun':['4270','4271','4272'],
 'pingxi':['7330','7331','7332','7333','7334','7335','7336'],
 'shenao':['7360','7361','7362'],
}
DEFAULT_SPEED={'jiji':45,'pingxi':30,'shenao':40} # untagged ways; 90 elsewhere
# DTM is ground level: rails are 10 m above it at viaduct stations. No branch station is underground (-15 m).
ELEVATED={'1191','1192','1193','1194','4271','4272'}
MAX_TURN=60  # a train cannot reverse at a switch
# Curve limits by radius (m): Taroko, Puyuma, other trains, railcars / EMU / E1000 push-pull.
CURVE_RADIUS=[100,125,150,175,200,225,250,300,350,400,450,500,600,700,800,900,1000]
CURVE_LIMIT=np.array([[35,35,35,40],[35,35,35,40],[60,40,40,45],[65,45,45,50],[70,60,50,55],[70,60,50,55],[75,65,55,60],[80,70,60,65],[85,75,65,70],[90,80,70,75],[100,90,75,80],[105,95,80,85],[110,100,85,90],[120,115,95,100],[130,120,105,110],[130,130,115,120],[130,130,120,125],[130,130,130,130]])
def dist(a,b):return math.hypot((a[0]-b[0])*111195,(a[1]-b[1])*111195*math.cos(math.radians((a[0]+b[0])/2)))
def heading(a,b):return math.degrees(math.atan2((b[1]-a[1])*math.cos(math.radians(a[0])),b[0]-a[0]))
def turn(a,b,c):return abs((heading(b,c)-heading(a,b)+540)%360-180)

coords={};adj=defaultdict(dict)
for w in json.load(open(BASE/'支線OSM.json'))['elements']:
 t=w.get('tags',{})
 if w['type']!='way' or t.get('gauge','1067')!='1067' or t.get('usage') in ('military','industrial','tourism'):continue
 pts=[(p['lat'],p['lon']) for p in w['geometry']];speed=float(t.get('maxspeed',0))
 cost=2.8 if t.get('service') in ('siding','yard','spur') else 1
 for (i,a),(j,b) in zip(zip(w['nodes'],pts),zip(w['nodes'][1:],pts[1:])):
  coords[i]=a;coords[j]=b;L=dist(a,b)
  adj[i][j]=adj[j][i]=(L,L*cost,speed)

network=json.load(open(OUT/'network.json'));stations=network['stations']
names={r['stationCode']:r for r in json.load(open(BASE/'台鐵各車站座標.json'))}
dtm=json.load(open(BASE/'dtm_samples.json'))
new=set(s for ids in LINES.values() for s in ids)
assert not {e['line'] for e in network['edges']}&set(LINES),'Branch lines are already present'
for k in sorted(new-set(stations)):
 r=names[k];stations[k]={'id':k,'name':r['stationName'],'ll':list(map(float,r['gps'].split())),'height':round(dtm[r['stationName']]+10*(k in ELEVATED),2),'heightSource':'20m DTM station pixel + agreed correction'}
network['stations']=stations={k:stations[k] for k in sorted(stations)}

def snaps(k):
 # Segments near the platform: (distance, from node, to node, offset, point).
 p=stations[k]['ll'];out=[]
 for i in adj:
  if dist(p,coords[i])>600:continue
  for j,(L,_,_) in adj[i].items():
   a,b=coords[i],coords[j];c=math.cos(math.radians(a[0]))
   dx,dy=(b[1]-a[1])*c,b[0]-a[0];f=max(0,min(1,(((p[1]-a[1])*c)*dx+(p[0]-a[0])*dy)/(dx*dx+dy*dy or 1)))
   q=(a[0]+f*(b[0]-a[0]),a[1]+f*(b[1]-a[1]));d=dist(p,q)
   if d<60:out.append((d,i,j,f,q))
 return out
def path(a,b):
 # Search over directed segments so that a route never doubles back.
 best={};prev={};queue=[];goals=defaultdict(list)
 for d,i,j,f,q in snaps(b):goals[(i,j)].append((d,f,q))
 end=(math.inf,None,None)
 for d,i,j,f,q in snaps(a):
  L,c,_=adj[i][j]
  for d2,f2,q2 in goals.get((i,j),[]):
   if f2>f and d*4+d2*4+c*(f2-f)<end[0]:end=(d*4+d2*4+c*(f2-f),None,(q,q2,(i,j)))
  v=d*4+c*(1-f)
  if v<best.get((i,j),math.inf):best[(i,j)]=v;prev[(i,j)]=(None,q);heapq.heappush(queue,(v,(i,j)))
 while queue:
  v,s=heapq.heappop(queue)
  if v>best[s] or v>=end[0]:continue
  i,j=s
  for k,(L,c,_) in adj[j].items():
   if k==i or turn(coords[i],coords[j],coords[k])>MAX_TURN:continue
   for d,f,q in goals.get((j,k),[]):
    if v+c*f+d*4<end[0]:end=(v+c*f+d*4,s,(q,(j,k)))
   if v+c<best.get((j,k),math.inf):best[(j,k)]=v+c;prev[(j,k)]=(s,None);heapq.heappush(queue,(v+c,(j,k)))
 assert end[2],(a,b)
 if end[1] is None:q,q2,s=end[2];return [q,q2],[adj[s[0]][s[1]][2]]
 q,last=end[2];pts=[q];speeds=[adj[last[0]][last[1]][2]];s=end[1]
 while s:
  pts.append(coords[s[1]]);speeds.append(adj[s[0]][s[1]][2]);p,start=prev[s]
  if p is None:pts.append(start)
  s=p
 return pts[::-1],speeds[::-1]
rows=[]
for line,ids in LINES.items():
 for a,b in zip(ids,ids[1:]):
  pts,speeds=path(a,b);seg=[dist(x,y) for x,y in zip(pts,pts[1:])];cum=np.r_[0,np.cumsum(seg)];L=float(cum[-1])
  n=max(2,math.ceil(L/25)+1);ss=np.linspace(0,L,n);p=np.array(pts);la=np.interp(ss,cum,p[:,0]);lo=np.interp(ss,cum,p[:,1])
  ds=L/(n-1);h=np.unwrap(np.arctan2(np.diff(la),np.diff(lo)*math.cos(math.radians(la.mean()))))
  h=gaussian_filter1d(h,max(1,50/ds),mode='nearest');r=1/np.maximum(np.abs(np.gradient(h,ds)) if len(h)>1 else np.zeros(1),1e-7);r=np.r_[r,r[-1]]
  speeds=[v or DEFAULT_SPEED.get(line,90) for v in speeds]
  limit=np.array(speeds)[np.clip(np.searchsorted(cum,ss,side='right')-1,0,len(speeds)-1)]
  limits=np.minimum(CURVE_LIMIT[np.searchsorted(CURVE_RADIUS,r,side='right')],limit[:,None])
  grade=(stations[b]['height']-stations[a]['height'])/L*1000
  network['edges'].append({'a':a,'b':b,'line':line,'length':round(L,2),'ll':[[round(float(x),6),round(float(y),6)] for x,y in zip(la,lo)],
   'limits':limits.astype(float).tolist(),'grade':[round(grade,4)]*n,'radius':np.round(np.minimum(r,1e6),1).tolist(),
   'cant':np.round(np.minimum(105,1.067*limits.mean(axis=1)**2/(.127*r)),2).tolist()})
  s1,s2=dist(stations[a]['ll'],pts[0]),dist(stations[b]['ll'],pts[-1])
  rows.append([line,a,b,'ok',round(L,2),round(s1,2),round(s2,2),round(grade,4)])
  print(line,stations[a]['name'],stations[b]['name'],round(L),'snap',round(s1),round(s2),'grade',round(grade,1),'speed',limits[:,3].min(),limits[:,3].max(),'curve-limited',f'{np.mean(limits[:,3]<limit):.0%}')
 network['lines'][line]=ids
json.dump(network,open(OUT/'network.json','w'),ensure_ascii=False,separators=(',',':'))
with open(OUT/'route-audit.csv','a',newline='') as f:csv.writer(f,lineterminator='\r\n' if b'\r\n' in open(OUT/'route-audit.csv','rb').read() else '\n').writerows(rows)
