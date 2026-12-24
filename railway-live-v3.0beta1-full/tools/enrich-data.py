from pathlib import Path
import json,math,numpy as np
from scipy.ndimage import gaussian_filter1d
p=Path(__file__).resolve().parents[1]/'public/tra-beta/network.json'
d=json.load(open(p))
for e in d['edges']:
 a=np.array(e['ll']);n=len(a);ds=e['length']/(n-1)
 h=np.unwrap(np.arctan2(np.diff(a[:,0]),np.diff(a[:,1])*math.cos(math.radians(np.mean(a[:,0])))))
 h=gaussian_filter1d(h,max(1,50/ds),mode='nearest');r=1/np.maximum(abs(np.gradient(h,ds)) if len(h)>1 else np.array([0]),1e-7);r=np.r_[r,r[-1]]
 speeds=np.array(e['limits']);west=e['line'] in ['mountain','coastal','south','chengzhui'] or (e['line']=='west' and int(e['a'])>=1040)
 avg=np.mean(speeds[:,1:] if west else speeds,axis=1);cant=np.minimum(105,1.067*avg**2/(.127*r))
 e['radius']=np.round(np.minimum(r,1000000),1).tolist();e['cant']=np.round(cant,2).tolist()
json.dump(d,open(p,'w'),ensure_ascii=False,separators=(',',':'))
