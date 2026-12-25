"""Build passenger map geometry from user-supplied OSM extracts and surveyed station estimates.
Offline display only; not operational railway data."""
import json,glob,math,heapq,csv,collections,sys
from pathlib import Path
import numpy as np
from scipy.spatial import cKDTree
from scipy.ndimage import gaussian_filter1d
BASE=Path(sys.argv[1] if len(sys.argv)>1 else '../inputs')
OUT=Path(__file__).resolve().parents[1]/'public/tra-beta'
unpacked=BASE.parent/'unpacked'
def readcsv(path):return list(csv.DictReader(open(path,encoding='utf-8-sig')))
def load_multi(path):
 s=path.read_text(); dec=json.JSONDecoder();i=0
 while i<len(s):
  while i<len(s) and s[i].isspace():i+=1
  if i>=len(s):break
  v,i=dec.raw_decode(s,i);yield v
def dist(a,b):
 return math.hypot((a[0]-b[0])*111195,(a[1]-b[1])*111195*math.cos(math.radians((a[0]+b[0])/2)))
def xy(a):return (a[0]*111195,a[1]*101500)
ways={}
for f in BASE.glob('*.txt'):
 if f.name.startswith('historical-spec-'):continue
 for d in load_multi(f):
  for w in d['elements']:
   t=w.get('tags',{})
   if w['type']=='way' and t.get('railway')=='rail' and t.get('gauge','1067')=='1067' and 'geometry' in w:ways[w['id']]=w
coords=[];adj=collections.defaultdict(dict);nodes={}
def node(key,p):
 if key not in nodes:nodes[key]=len(coords);coords.append(p)
 return nodes[key]
def conn(a,b,penalty):
 d=dist(coords[a],coords[b]);z=d*penalty
 if a!=b and z<adj[a].get(b,float('inf')):adj[a][b]=z;adj[b][a]=z
for w in ways.values():
 t=w.get('tags',{});penalty=2.8 if t.get('service') in ('siding','yard','spur') else 1.
 pts=[(p['lat'],p['lon']) for p in w['geometry']]
 for j,(a,b) in enumerate(zip(pts,pts[1:])):
  u=node(w['nodes'][j],a);n=max(1,math.ceil(dist(a,b)/25))
  for k in range(1,n+1):
   f=k/n;p=(a[0]+f*(b[0]-a[0]),a[1]+f*(b[1]-a[1]))
   v=node(w['nodes'][j+1] if k==n else (w['id'],j,k),p);conn(u,v,penalty);u=v
print('OSM graph',len(ways),len(coords),flush=True)
tree=cKDTree([xy(p) for p in coords])
# Merge only essentially coincident ends from separate OSM export snapshots.
for u,p in enumerate(coords):
 if len(adj[u])==1:
  for v in tree.query_ball_point(xy(p),2):
   if dist(p,coords[v])<1.5:conn(u,v,1.5)
S={r['stationCode']:{'id':r['stationCode'],'name':r['stationName'],'ll':list(map(float,r['gps'].split()))} for r in json.load(open(BASE/'台鐵各車站座標.json'))}
S['5010']['ll']=[22.652138,120.5028742];S['4420']['ll']=[22.6371277778,120.3260083333]
# Heping: the published point is the station building, 150 m from the main line beside freight sidings.
S['7060']['ll']=[24.297988,121.754822]
S.update({'X-CENTRAL':{'id':'X-CENTRAL','name':'中央號誌','ll':[22.2751,120.7421166667]},'X-PUAN':{'id':'X-PUAN','name':'菩安號誌','ll':[22.2933861111,120.8202]},'X-GUZHUANG':{'id':'X-GUZHUANG','name':'古莊','ll':[22.3456361111,120.8777583333]}})
def code_range(lo,hi):return sorted(k for k in S if k.isdigit() and int(lo)<=int(k)<=int(hi) and int(k)%10==0)
west=code_range(900,1250)+['1075','1105'];west=sorted(west)
mount=['1250']+code_range(3140,3360)
coast=['1250']+code_range(2110,2260)+['3360']
south=code_range(3360,5120)
east=code_range(6000,7110)+['7130']+code_range(7140,7390);east=[k for k in east if k not in ('7120',)]
southlink=['5120','5130','5140','5160','5170','X-CENTRAL','X-PUAN','X-GUZHUANG','5190','5200','5210','5220','5230','5240','6000']
lines={'west':west,'mountain':mount,'coastal':coast,'south':south,'southlink':southlink,'east':east+['0920'],'suao':['7130','7120'],'chengzhui':['2260','3350']}
used={x for ids in lines.values() for x in ids}
heights={}
for name in ['rail_base_data/rail_heights_updated.csv','rail_base_data_coastal/coastal_heights.csv']:
 for r in readcsv(unpacked/name):heights[r['station']]=(float(r['rail_m']),r.get('source','existing corrected heights'))
underground='南港 松山 臺北 萬華 板橋 臺南 左營 內惟 美術館 鼓山 三塊厝 高雄 民族 科工館 正義 鳳山 林榮新光'.split()
elevated='汐止 汐科 浮洲 豐原 栗林 潭子 頭家厝 松竹 太原 精武 臺中 五權 大慶 員林 屏東 歸來 麟洛 西勢 竹田 潮州'.split()
def corr(n):return -15 if n in underground else 10 if n in elevated else -5 if n in ['基隆','新左營'] else 0
for r in readcsv(unpacked/'448_rebuilt/stations.csv'):
 n=r['station']
 if n not in heights and r.get('DTM'):heights[n]=(float(r['DTM'])+corr(n),'existing 448 DTM + correction')
# Fallback user-provided elevations if no measured DTM is available.
for n,h in [('基隆',2),('三坑',4),('蘇澳',6),('鳳鳴',55),('平鎮',140),('加祿',6),('內獅',9),('枋山',48),('大武',19),('瀧溪',7),('金崙',16),('太麻里',56),('知本',21),('康樂',55)]:heights.setdefault(n,(h+corr(n),'provisional user table / interpolated missing station'))
heights.update({'泰安':(225.47,'user fixed'),'枋野':(135,'user fixed'),'中央號誌':(167.04,'user fixed'),'菩安號誌':(142.72,'user fixed'),'古莊':(65,'user fixed')})
# Optional station DEM sampling generated separately.
if (BASE/'dtm_samples.json').exists():
 for n,h in json.load(open(BASE/'dtm_samples.json')).items():
  if n not in ['泰安','枋野','中央號誌','菩安號誌','古莊']:heights[n]=(h+corr(n),'20m DTM station pixel + agreed correction')
# Candidate path endpoints on actual track; station snap penalty discourages wrong platforms.
def candidates(k):
 p=S[k]['ll'];ds,ix=tree.query(xy(p),k=24)
 return {int(i):dist(p,coords[int(i)]) for i in ix if dist(p,coords[int(i)])<=max(80,ds[0]+35)}
C={k:candidates(k) for k in used}
def path(a,b):
 A,B=C[a],C[b]
 if not A or not B:return None
 best={u:4*d for u,d in A.items()};prev={u:None for u in A};Q=[(v,u) for u,v in best.items()];heapq.heapify(Q);end=None;cost=float('inf')
 direct=dist(S[a]['ll'],S[b]['ll'])
 while Q:
  d,u=heapq.heappop(Q)
  if d!=best[u]:continue
  if d>=cost or d>max(40000,direct*4):break
  if u in B and d+B[u]*4<cost:end=u;cost=d+B[u]*4
  for v,w in adj[u].items():
   nd=d+w
   if nd<best.get(v,float('inf')):best[v]=nd;prev[v]=u;heapq.heappush(Q,(nd,v))
 if end is None:return None
 p=[];u=end
 while u is not None:p.append(coords[u]);u=prev[u]
 return p[::-1]
bounds=np.array([100,125,150,175,200,225,250,300,350,400,450,500,600,700,800,900,1000])
limits=np.array([[35,35,35,40],[35,35,35,40],[60,40,40,45],[65,45,45,50],[70,60,50,55],[70,60,50,55],[75,65,55,60],[80,70,60,65],[85,75,65,70],[90,80,70,75],[100,90,75,80],[105,95,80,85],[110,100,85,90],[120,115,95,100],[130,120,105,110],[130,130,115,120],[130,130,120,125],[130,130,130,130]])
edges=[];audit=[];seen=set()
for name,ids in lines.items():
 for a,b in zip(ids,ids[1:]):
  if (a,b) in seen:continue
  seen.add((a,b));p=path(a,b)
  if not p or len(p)<2:
   print('MISSING',name,S[a]['name'],S[b]['name'],flush=True);audit.append([name,a,b,'missing','','','','']);continue
  cum=np.r_[0,np.cumsum([dist(x,y) for x,y in zip(p,p[1:])])]
  L=cum[-1];snap1=dist(S[a]['ll'],p[0]);snap2=dist(S[b]['ll'],p[-1])
  if L<50 or L>dist(S[a]['ll'],S[b]['ll'])*4+500 or max(snap1,snap2)>200:
   print('SUSPECT',name,S[a]['name'],S[b]['name'],L,snap1,snap2,flush=True);audit.append([name,a,b,'suspect',L,snap1,snap2,'']);continue
  n=max(2,int(math.ceil(L/25))+1);ss=np.linspace(0,L,n);arr=np.asarray(p);la=np.interp(ss,cum,arr[:,0]);lo=np.interp(ss,cum,arr[:,1])
  # Curvature from unwrapped heading smoothed across 150m, no sharp station-snap connectors.
  dx=np.diff(lo)*111195*math.cos(math.radians(np.mean(la)));dy=np.diff(la)*111195
  head=np.unwrap(np.arctan2(dy,dx));head=gaussian_filter1d(head,max(1,50/(L/(n-1))),mode='nearest')
  k=np.abs(np.gradient(head,L/(n-1))) if len(head)>1 else np.zeros(len(head))
  r=1/np.maximum(k,1e-7);idx=np.searchsorted(bounds,r,side='right')
  lim=limits[idx];lim=np.vstack([lim,lim[-1]])
  if {a,b} & {'7140'}:
   lim[:,0]=np.maximum(lim[:,0],0) # explicit local restriction only if geometry implies tight curve
   close=np.r_[r,r[-1]]<350;lim[close]=np.minimum(lim[close],[75,75,65,70])
  h1=heights.get(S[a]['name']);h2=heights.get(S[b]['name'])
  grade=0 if not h1 or not h2 else (h2[0]-h1[0])/L*1000
  # Exact two-slope estimate around the supplied summit, preserving measured path length.
  grades=[round(grade,4)]*n
  if a=='X-CENTRAL' and b=='X-PUAN':
   summit=(175-h1[0])/.002
   if summit<L:grades=[2 if x<summit else round((h2[0]-175)/(L-summit)*1000,4) for x in ss]
  arrout=[[round(float(x),6),round(float(y),6)] for x,y in zip(la,lo)]
  # Radius/limits are model estimates, not signalling/operational restrictions.
  edges.append({'a':a,'b':b,'line':name,'length':round(float(L),2),'ll':arrout,'limits':lim.tolist(),'grade':grades})
  audit.append([name,a,b,'ok' if h1 and h2 else 'height_missing',round(L,2),round(snap1,2),round(snap2,2),round(grade,4)])
for k in used:
 s=S[k];h=heights.get(s['name']);s['height']=h[0] if h else None;s['heightSource']=h[1] if h else 'missing'
json.dump({'version':'3.0beta1','stations':{k:S[k] for k in sorted(used)},'edges':edges,'lines':lines},open(OUT/'network.json','w'),ensure_ascii=False,separators=(',',':'))
with open(OUT/'route-audit.csv','w') as f:
 w=csv.writer(f);w.writerow(['line','from','to','status','length_m','snap_from_m','snap_to_m','grade_permille']);w.writerows(audit)
print('stations',len(used),'edges',len(edges),'missing',len(audit)-len(edges),'height missing',[S[k]['name'] for k in used if S[k]['height'] is None],flush=True)
