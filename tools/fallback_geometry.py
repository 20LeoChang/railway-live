"""Restore missing OSM graph edges using previous measured route coordinate sequences."""
import csv,json,sys,math
from pathlib import Path
from osgeo import osr
import numpy as np
base=Path(sys.argv[1]);u=base.parent/'unpacked'
def rows(f):return list(csv.DictReader(open(f,encoding='utf-8-sig')))
s=osr.SpatialReference();s.ImportFromEPSG(3826);t=osr.SpatialReference();t.ImportFromEPSG(4326);t.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER);tr=osr.CoordinateTransformation(s,t)
w=rows(u/'rail_base_data/rail_speed_profile.csv')
x=np.array([float(r['chainage_m']) for r in w]);ll=np.array([[p[1],p[0]] for p in tr.TransformPoints([(float(r['x_tm2']),float(r['y_tm2'])) for r in w])]);lim=np.array([[int(float(r[k])) for k in ['TEMU1000_kmh','TEMU2000_kmh','other_kmh','EMU_DMU_E1000_kmh']] for r in w])
n=rows(u/'448_rebuilt/track.csv');nx=np.array([float(r['distance_m']) for r in n]);nll=np.array([[float(r['lat']),float(r['lon'])] for r in n])
ws={r['station']:float(r['chainage_m']) for r in rows(u/'rail_base_data/rail_station_chainage.csv')};ns={r['station']:float(r['distance_m']) for r in rows(u/'448_rebuilt/stations.csv')}
out=Path(__file__).resolve().parents[1]/'public/tra-beta';d=json.load(open(out/'network.json'));audit=rows(out/'route-audit.csv')
for r in audit:
 if r['status'] not in ('missing','suspect'):continue
 a,b=r['from'],r['to'];sa,sb=d['stations'][a],d['stations'][b];an,bn=sa['name'],sb['name']
 if an in ws and bn in ws:xs,ls,tab,U,V=x,ll,lim,ws[an],ws[bn]
 elif an in ns and bn in ns:xs,ls,tab,U,V=nx,nll,None,ns[an],ns[bn]
 else:print('NO FALLBACK',an,bn);continue
 # Reproject each supplied station coordinate onto the known path near its previous chainage.
 def nearest(z,station):
  q=np.asarray(station['ll']);ii=np.where(abs(xs-z)<1000)[0]
  if not len(ii):return z
  return float(xs[ii[np.argmin(np.sum(((ls[ii]-q)*[111195,101500])**2,axis=1))]])
 U,V=nearest(U,sa),nearest(V,sb)
 L=abs(V-U);ss=np.linspace(U,V,max(2,math.ceil(L/25)+1));l=np.column_stack([np.interp(ss,xs,ls[:,i]) for i in range(2)])
 if tab is None:
  # Recompute local curvature of previous genuine OSM path, conservative when noisy.
  dx=np.diff(l[:,1])*101500;dy=np.diff(l[:,0])*111195;heads=np.unwrap(np.arctan2(dy,dx));h=np.convolve(np.pad(heads,(3,3),mode='edge'),np.ones(7)/7,mode='valid');rad=1/np.maximum(abs(np.gradient(h,L/(len(ss)-1))),1e-7);rad=np.r_[rad,rad[-1]]
  bounds=[100,125,150,175,200,225,250,300,350,400,450,500,600,700,800,900,1000];tbl=[[35,35,35,40],[35,35,35,40],[60,40,40,45],[65,45,45,50],[70,60,50,55],[70,60,50,55],[75,65,55,60],[80,70,60,65],[85,75,65,70],[90,80,70,75],[100,90,75,80],[105,95,80,85],[110,100,85,90],[120,115,95,100],[130,120,105,110],[130,130,115,120],[130,130,120,125],[130,130,130,130]]
  limits=np.array(tbl)[np.searchsorted(bounds,rad,side='right')].tolist()
 else:limits=tab[np.clip(np.searchsorted(xs,ss),0,len(xs)-1)].tolist()
 if U>V: pass
 grade=(sb['height']-sa['height'])/L*1000
 d['edges'].append(dict(a=a,b=b,line=r['line'],length=round(L,2),ll=np.round(l,6).tolist(),limits=limits,grade=[round(grade,4)]*len(ss),source='previous OSM route profile'))
 def distance(p,q):return math.hypot((p[0]-q[0])*111195,(p[1]-q[1])*101500)
 r.update(status='restored_previous_geometry',length_m=str(round(L,2)),snap_from_m=str(round(distance(l[0],sa['ll']),2)),snap_to_m=str(round(distance(l[-1],sb['ll']),2)),grade_permille=str(round(grade,4)));print('RESTORED',an,bn,round(L))
json.dump(d,open(out/'network.json','w'),ensure_ascii=False,separators=(',',':'));f=open(out/'route-audit.csv','w');wr=csv.DictWriter(f,fieldnames=audit[0].keys());wr.writeheader();wr.writerows(audit)
