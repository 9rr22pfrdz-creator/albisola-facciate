import json, math, sys, re
import xml.etree.ElementTree as ET
from shapely.geometry import Polygon, LineString, Point, box, shape, mapping
from shapely.strtree import STRtree
from shapely.ops import transform
from pyproj import Transformer

OSM='map.osm'
ZONE=dict(id='centro', name='Centro: lungomare, Corso Ferrari e centro storico', bbox=(8.5085,44.3288,8.5178,44.3342), start=0)
if len(sys.argv)>1: ZONE['bbox']=tuple(map(float,sys.argv[1].split(',')))
if len(sys.argv)>2: ZONE['id']=sys.argv[2]
if len(sys.argv)>3: ZONE['name']=sys.argv[3]
if len(sys.argv)>4: ZONE['start']=int(sys.argv[4])
fwd=Transformer.from_crs(4326,32632,always_xy=True).transform
inv=Transformer.from_crs(32632,4326,always_xy=True).transform

root=ET.parse(OSM).getroot()
nodes={}; addr=[]
for n in root.findall('node'):
    lon,lat=float(n.get('lon')),float(n.get('lat'))
    nodes[int(n.get('id'))]=(lon,lat)
    tg={x.get('k'):x.get('v') for x in n.findall('tag')}
    if 'addr:housenumber' in tg: addr.append((fwd(lon,lat),tg.get('addr:street'),tg['addr:housenumber']))
ways=[]
for w in root.findall('way'):
    tg={x.get('k'):x.get('v') for x in w.findall('tag')}
    pts=[fwd(*nodes[int(x.get('ref'))]) for x in w.findall('nd') if int(x.get('ref')) in nodes]
    ways.append((int(w.get('id')),tg,pts))

ROAD_OK={'primary','secondary','tertiary','unclassified','residential','living_street','pedestrian','service','primary_link','secondary_link','tertiary_link','road'}
def road_ok(tg):
    h=tg.get('highway')
    if h in ROAD_OK:
        if h=='service' and tg.get('service') in ('parking_aisle','driveway','drive-through'): return False
        return True
    if h=='footway':
        return tg.get('footway') not in ('sidewalk','crossing','traffic_island','link') and bool(tg.get('name'))
    return False
roads=[]
for i,tg,pts in ways:
    if 'highway' in tg and road_ok(tg) and len(pts)>=2 and tg.get('tunnel') not in ('yes','building_passage') and tg.get('layer','0') in ('0','1'):
        roads.append((i,tg.get('name') or tg.get('ref') or '', LineString(pts), tg['highway']))
bld=[]
for i,tg,pts in ways:
    if 'building' in tg and len(pts)>=4 and pts[0]==pts[-1]:
        p=Polygon(pts)
        if not p.is_valid: p=p.buffer(0)
        if p.geom_type!='Polygon' or p.area<18: continue
        if tg['building'] in ('roof','shed','garage','garages','carport','hut','kiosk','greenhouse','service','ruins'): continue
        bld.append((i,tg,p))
print('roads',len(roads),'buildings',len(bld),file=sys.stderr)
rtree=STRtree([r[2] for r in roads]); btree=STRtree([b[2] for b in bld])
bgeom=[b[2] for b in bld]

lon0,lat0,lon1,lat1=ZONE['bbox']
Z=box(*[*fwd(lon0,lat0),*fwd(lon1,lat1)])
MAXD=25.0; MAXANG=22.0; MINLEN=2.5; SPLIT=28.0
def ang(dx,dy): return math.degrees(math.atan2(dy,dx))
def angdiff(a,b):
    d=abs(a-b)%180
    return min(d,180-d)
def bearing(dx,dy): # compass bearing from dx(east),dy(north)
    return (math.degrees(math.atan2(dx,dy))+360)%360

facs=[]
for bi,(oid,tg,poly) in enumerate(bld):
    if not Z.contains(poly.centroid): continue
    ring=list(poly.exterior.coords)
    if not poly.exterior.is_ccw: ring=ring[::-1]   # CCW: interior on left, outward normal = right of direction
    ne=len(ring)-1
    info=[]
    for k in range(ne):
        a,b=ring[k],ring[k+1]
        dx,dy=b[0]-a[0],b[1]-a[1]; L=math.hypot(dx,dy)
        if L<0.5: info.append(None); continue
        mid=((a[0]+b[0])/2,(a[1]+b[1])/2)
        nx,ny=dy/L,-dx/L   # outward normal (right of dir for CCW)
        best=None
        mp=Point(mid)
        for ri in rtree.query(mp.buffer(MAXD)):
            r=roads[ri]
            d=r[2].distance(mp)
            if d>MAXD: continue
            s=r[2].project(mp); q=r[2].interpolate(s)
            # local road direction
            s1=max(0,s-3); s2=min(r[2].length,s+3)
            p1=r[2].interpolate(s1); p2=r[2].interpolate(s2)
            rd=ang(p2.x-p1.x,p2.y-p1.y)
            if angdiff(ang(dx,dy),rd)>MAXANG: continue
            vx,vy=q.x-mid[0],q.y-mid[1]
            if d>0.3 and (vx*nx+vy*ny)/d<0.5: continue    # road must be on outward side
            if d<=0.3 and False: continue
            # occlusion: line of sight from slightly outside mid to road point
            ls=LineString([(mid[0]+nx*0.3,mid[1]+ny*0.3),(q.x,q.y)])
            blocked=False
            if d>1:
                for bj in btree.query(ls):
                    if bj!=bi and bgeom[bj].intersects(ls) and bgeom[bj].intersection(ls).length>0.5: blocked=True;break
            if blocked: continue
            score=d+(0 if r[1] else 6)    # prefer named roads
            if best is None or score<best[0]: best=(score,ri,d,q,(nx,ny))
        info.append(best and dict(road=best[1],d=best[2],q=(best[3].x,best[3].y),n=best[4],a=a,b=b,L=L))
    # runs: group consecutive edges with same road name key and similar direction
    def key(x): return None if x is None else (roads[x['road']][1] or ('#'+str(roads[x['road']][0])))
    runs=[];cur=[]
    for k in range(ne):
        x=info[k]
        if x is None:
            if cur: runs.append(cur);cur=[]
            continue
        if cur and (key(cur[-1][1])!=key(x) or angdiff(ang(cur[-1][1]['b'][0]-cur[-1][1]['a'][0],cur[-1][1]['b'][1]-cur[-1][1]['a'][1]),ang(x['b'][0]-x['a'][0],x['b'][1]-x['a'][1]))>25):
            runs.append(cur);cur=[]
        cur.append((k,x))
    if cur: runs.append(cur)
    # cyclic merge
    if len(runs)>1 and runs[0][0][0]==0 and runs[-1][-1][0]==ne-1 and key(runs[0][0][1])==key(runs[-1][-1][1]):
        runs[0]=runs[-1]+runs[0]; runs.pop()
    for run in runs:
        total=sum(x['L'] for _,x in run)
        if total<MINLEN*1.4 and total<4: continue
        nparts=max(1,math.ceil(total/SPLIT))
        pts=[run[0][1]['a']]+[x['b'] for _,x in run]
        line=LineString(pts)
        parts=[]
        if nparts==1: parts=[(line,run)]
        else:
            # split by cumulative length at edge boundaries closest to equal division
            cum=0;seg=[];target=total/nparts;
            for kx in run:
                seg.append(kx);cum+=kx[1]['L']
                if cum>=target*(len(parts)+1)-1e-6 and len(parts)<nparts-1:
                    parts.append(seg);seg=[]
            if seg: parts.append(seg)
            parts=[(LineString([s[0][1]['a']]+[x['b'] for _,x in s]),s) for s in parts]
        for ln,seg in parts:
            L=ln.length
            if L<3: continue
            # weighted outward normal
            nx=sum(x['n'][0]*x['L'] for _,x in seg);ny=sum(x['n'][1]*x['L'] for _,x in seg);nl=math.hypot(nx,ny) or 1
            nx,ny=nx/nl,ny/nl
            m=ln.interpolate(L/2)
            ri=max(seg,key=lambda kx:kx[1]['L'])[1]['road']
            r=roads[ri]
            dmin=min(x['d'] for _,x in seg)
            facs.append(dict(osm=oid,btype=tg['building'],btag=tg,line=ln,len=L,mid=(m.x,m.y),n=(nx,ny),road=r[1],roadid=r[0],hw=r[3],dist=dmin,
                             q=max(seg,key=lambda kx:kx[1]['L'])[1]['q'],poly=poly))
print('raw facades',len(facs),file=sys.stderr)

# housenumbers
def clean(s): return (s or '').strip().lower()
def civici(f):
    nums=[]
    t=f['btag']
    if 'addr:housenumber' in t and (not t.get('addr:street') or clean(t['addr:street'])==clean(f['road']) or not f['road']):
        nums.append(t['addr:housenumber'])
    line=f['line'].buffer(10); 
    for (p,st,hn) in addr:
        pt=Point(p)
        if f['poly'].contains(pt) or line.contains(pt):
            if st and f['road'] and clean(st)!=clean(f['road']): continue
            if not st and not f['poly'].contains(pt): continue
            nums.append(hn)
    def k(s):
        m=re.match(r'(\d+)(.*)',s); return (int(m.group(1)),m.group(2)) if m else (9999,s)
    nums=sorted(set(nums),key=k)
    return nums
for f in facs: f['civici']=civici(f)

# order: by street name, then along dominant direction (sort by position along road: use projection onto road line), then ids
byroad={}
for f in facs: byroad.setdefault(f['road'] or '(senza nome)',[]).append(f)
roadline={}
for f in facs:
    for r in roads:
        if r[0]==f['roadid']: roadline[f['roadid']]=r[2]
for name,fl in byroad.items():
    for f in fl:
        rl=roadline[f['roadid']]
        f['s']=rl.project(Point(f['mid']))
    # side (left/right of road) to split order: 0/1
    for f in fl:
        rl=roadline[f['roadid']]; s=rl.project(Point(f['mid']))
        p1=rl.interpolate(max(0,s-2)); p2=rl.interpolate(min(rl.length,s+2))
        cr=(p2.x-p1.x)*(f['mid'][1]-p1.y)-(p2.y-p1.y)*(f['mid'][0]-p1.x)
        f['side']=0 if cr>0 else 1

MERGE_MAX=36.0
def merge_group(fl):
    fl=sorted(fl,key=lambda f:(f['roadid'],f['side'],f['s']))
    out=[];cur=[]
    def dirof(f):
        c=list(f['line'].coords);return ang(c[-1][0]-c[0][0],c[-1][1]-c[0][1])
    def close(cur):
        if not cur: return
        L=sum(f['len'] for f in cur)
        if len(cur)==1: g=dict(cur[0]);g['members']=[cur[0]];g['osms']=[cur[0]['osm']];out.append(g);return
        # middle member by cumulative length
        cum=0;mm=cur[-1]
        for f in cur:
            if cum+f['len']>=L/2: mm=f;break
            cum+=f['len']
        nx=sum(f['n'][0]*f['len'] for f in cur);ny=sum(f['n'][1]*f['len'] for f in cur);nl=math.hypot(nx,ny) or 1
        from shapely.geometry import MultiLineString
        g=dict(mm);g['line']=MultiLineString([f['line'] for f in cur]);g['len']=L;g['n']=(nx/nl,ny/nl)
        g['civici']=[];g['members']=cur;g['osms']=sorted(set(f['osm'] for f in cur))
        for f in cur: g['civici']+=f['civici']
        out.append(g)
    for f in fl:
        if cur:
            p=cur[-1]
            same=(p['roadid']==f['roadid'] and p['side']==f['side'])
            gap=Point(p['line'].coords[-1]).distance(Point(f['line'].coords[0])) if same else 99
            gap=min(gap,p['line'].distance(f['line']))
            if same and gap<=5.0 and angdiff(dirof(p),dirof(f))<=20 and sum(x['len'] for x in cur)+f['len']<=MERGE_MAX:
                cur.append(f);continue
            close(cur);cur=[]
        cur=[f]
    close(cur)
    return out
for name in list(byroad):
    m=merge_group(byroad[name])
    byroad[name]=[g for g in m if g['len']>=5 or g.get('civici')]
print('after merge',sum(len(v) for v in byroad.values()),file=sys.stderr)
order=sorted(byroad.items(), key=lambda kv:(kv[0]=='(senza nome)', kv[0]))
feats=[];n=ZONE['start']
for name,fl in order:
    fl.sort(key=lambda f:(f['roadid'],f['side'],f['s']))
    for f in fl:
        n+=1
        mid=f['mid'];nx,ny=f['n']
        # street view viewpoint: on the road side, up to 18 m from facade
        q=f['q']; d=math.hypot(q[0]-mid[0],q[1]-mid[1])
        dd=min(max(d,5),16)
        vp=(mid[0]+nx*dd,mid[1]+ny*dd)
        head=bearing(mid[0]-vp[0],mid[1]-vp[1])
        lines=[f['line']] if f['line'].geom_type=='LineString' else list(f['line'].geoms)
        ml=inv(*mid); vl=inv(*vp)
        fid=f"{ZONE['id']}-{n}"
        civ=f['civici']
        if f.get('members'):
            import re as _re
            civ=sorted(set(civ),key=lambda x:(int(_re.match(r'\d+',x).group()) if _re.match(r'\d+',x) else 9999,x))
        feats.append({"type":"Feature","id":fid,"properties":{
            "n":n,"id":fid,"street":name if name!='(senza nome)' else None,"osm":f['osms'],"num":", ".join(civ[:6])+(f" +{len(civ)-6}" if len(civ)>6 else "") if civ else None,
            "len":round(f['len'],1),"c":[round(ml[0],6),round(ml[1],6)],"sv":[round(vl[0],6),round(vl[1],6)],"h":round(head)},
            "geometry":{"type":"MultiLineString","coordinates":[[[round(x,6),round(y,6)] for x,y in (inv(*c) for c in ln.coords)] for ln in lines]}})
print('facades',len(feats),'streets',len(order),'with civico',sum(1 for x in feats if x['properties']['num']),'unnamed',sum(1 for x in feats if not x['properties']['street']),file=sys.stderr)
import statistics
print('len median',statistics.median(f['properties']['len'] for f in feats),file=sys.stderr)
json.dump({"type":"FeatureCollection","zone":{"id":ZONE['id'],"name":ZONE['name'],"bbox":list(ZONE['bbox'])},"attribution":"© OpenStreetMap contributors (ODbL)","features":feats},open('zone-%s.geojson'%ZONE['id'],'w'),separators=(',',':'),ensure_ascii=False)
# buildings (faint) for the zone, slightly bigger bbox
bf=[]
Zb=Z.buffer(30)
for oid,tg,poly in bld:
    if Zb.intersects(poly):
        c=[inv(*p) for p in poly.exterior.coords]
        bf.append({"type":"Feature","properties":{"o":oid},"geometry":{"type":"Polygon","coordinates":[[[round(x,6),round(y,6)] for x,y in c]]}})
json.dump({"type":"FeatureCollection","features":bf},open('buildings-%s.geojson'%ZONE['id'],'w'),separators=(',',':'))
print('buildings out',len(bf),file=sys.stderr)
