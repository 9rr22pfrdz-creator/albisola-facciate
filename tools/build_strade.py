"""Costruisce data/strade.json (rete stradale selezionabile) dai file OSM scaricati con l'API /map.
Uso: python build_strade.py map_w.osm map_e.osm > strade.json"""
import sys, json, re, math, unicodedata
import xml.etree.ElementTree as ET
from shapely.geometry import LineString, MultiLineString, Point
from shapely.ops import linemerge, unary_union, transform
from pyproj import Transformer
fwd=Transformer.from_crs(4326,32632,always_xy=True).transform
inv=Transformer.from_crs(32632,4326,always_xy=True).transform
BBOX=(8.4960,44.3240,8.5240,44.3440)
OK={'primary','secondary','tertiary','unclassified','residential','living_street','pedestrian','service','primary_link','secondary_link','tertiary_link','road','footway','path'}
nodes={};ways={}
for fn in sys.argv[1:]:
    for ev,el in ET.iterparse(fn,events=('end',)):
        if el.tag=='node': nodes[int(el.get('id'))]=(float(el.get('lon')),float(el.get('lat')))
        elif el.tag=='way':
            tg={x.get('k'):x.get('v') for x in el.findall('tag')}
            if 'highway' in tg: ways[int(el.get('id'))]=(tg,[int(x.get('ref')) for x in el.findall('nd')])
        if el.tag in('node','way','relation'): el.clear()
def slug(s):
    s=unicodedata.normalize('NFKD',s).encode('ascii','ignore').decode().lower()
    return re.sub(r'[^a-z0-9]+','-',s).strip('-')
by={}
for wid,(tg,refs) in ways.items():
    h=tg['highway']
    if h not in OK: continue
    if tg.get('tunnel') in('yes','building_passage') or tg.get('access')=='private' and h=='service': continue
    name=tg.get('name') or (tg.get('ref') if h in('primary','secondary','tertiary') else None)
    if not name: continue
    if h in('footway','path') and tg.get('footway') in('sidewalk','crossing'): continue
    pts=[nodes[r] for r in refs if r in nodes]
    if len(pts)<2: continue
    if not any(BBOX[0]<=x<=BBOX[2] and BBOX[1]<=y<=BBOX[3] for x,y in pts): continue
    by.setdefault(slug(name),[]).append((h,pts,name))
RANK=['primary','secondary','tertiary','unclassified','residential','living_street','pedestrian','service','footway','path']
streets=[]
for key,wsn in by.items():
    import collections
    name=collections.Counter(w[2] for w in wsn).most_common(1)[0][0]
    ws=[(h,pts) for h,pts,_ in wsn]
    # componenti connesse (buffer 12 m)
    geoms=[LineString([fwd(*p) for p in pts]) for h,pts in ws]
    comps=[]
    for g,(h,pts) in zip(geoms,ws):
        merged=[c for c in comps if c['u'].distance(g)<12]
        new={'u':g,'g':[g],'h':[h]}
        for c in merged:
            new['g']+=c['g'];new['h']+=c['h'];new['u']=unary_union([new['u'],c['u']]);comps.remove(c)
        comps.append(new)
    cl=[]
    for c in comps:
        mp=linemerge(MultiLineString([ln for g in c['g'] for ln in ([g] if g.geom_type=='LineString' else list(g.geoms))]))
        lines=[mp] if mp.geom_type=='LineString' else list(mp.geoms)
        L=sum(l.length for l in lines)
        if L<25: continue
        hw=min(c['h'],key=lambda x:RANK.index(x))
        cl.append((lines,L,hw))
    # ordina componenti da ovest a est
    cl.sort(key=lambda t:min(p[0] for l in t[0] for p in l.coords))
    for ci,(lines,L,hw) in enumerate(cl):
        # asse dominante
        xs=[p[0] for l in lines for p in l.coords];ys=[p[1] for l in lines for p in l.coords]
        ew=(max(xs)-min(xs))>=(max(ys)-min(ys))
        out=[]
        for l in lines:
            l=l.simplify(1.0,preserve_topology=False)
            c=list(l.coords)
            a,b=c[0],c[-1]
            if ew: flip=a[0]>b[0]
            else: flip=a[1]>b[1]
            if flip: c=c[::-1]
            out.append(c)
        out.sort(key=lambda c:(c[0][0] if ew else c[0][1]))
        sid=slug(name)+('' if ci==0 else '-%d'%(ci+1))
        if len(cl)>1 and ci==0: sid=slug(name)
        ll=[[[round(x,5),round(y,5)] for x,y in (inv(*p) for p in c)] for c in out]
        streets.append({'id':sid,'name':name,'hw':hw,'len':round(L),'lines':ll})
streets.sort(key=lambda s:s['name'])
print(json.dumps({'v':1,'area':list(BBOX),'attribution':'© OpenStreetMap contributors (ODbL)','streets':streets},separators=(',',':'),ensure_ascii=False))
print(len(streets),'strade',sum(s['len'] for s in streets),'m',file=sys.stderr)
