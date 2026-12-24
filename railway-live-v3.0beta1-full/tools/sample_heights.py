import json,sys,glob
from osgeo import gdal,osr
from pathlib import Path
base=Path(sys.argv[1]); d=gdal.Open(glob.glob(sys.argv[2]+'/*.tif')[0]); src=osr.SpatialReference();src.ImportFromEPSG(4326);src.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER);target=d.GetSpatialRef();target.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER);tr=osr.CoordinateTransformation(src,target);inv=gdal.InvGeoTransform(d.GetGeoTransform());band=d.GetRasterBand(1);out={}
for s in json.load(open(base/'台鐵各車站座標.json')):
 n=s['stationName'];lat,lon=map(float,s['gps'].split())
 if n=='歸來':lat,lon=22.652138,120.5028742
 if n=='科工館':lat,lon=22.6371277778,120.3260083333
 x,y,_=tr.TransformPoint(lon,lat);px,py=gdal.ApplyGeoTransform(inv,x,y);a=band.ReadAsArray(int(px),int(py),1,1)
 if a is not None and -100<float(a[0,0])<4000:out[n]=round(float(a[0,0]),2)
json.dump(out,open(base/'dtm_samples.json','w'),ensure_ascii=False);print(len(out),'DTM samples')
