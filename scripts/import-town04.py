"""Bake the supplied static surface into local Cannon tiles (signed 16-bit mesh indices)."""
from pathlib import Path
import sys,struct,json,math,base64,collections
source=Path(sys.argv[1])
route=json.loads((source/'route.json').read_text())
blob=(source/'drive-surface.glb').read_bytes()
length=struct.unpack_from('<I',blob,12)[0]
doc=json.loads(blob[20:20+length]); raw=blob[28+length:]
def read(i):
    a=doc['accessors'][i];v=doc['bufferViews'][a['bufferView']]
    fmt=struct.Struct('<'+{'SCALAR':'','VEC3':'3'}[a['type']]+{5126:'f',5125:'I',5123:'H'}[a['componentType']])
    return [fmt.unpack_from(raw,v.get('byteOffset',0)+a.get('byteOffset',0)+k*v.get('byteStride',fmt.size)) for k in range(a['count'])]
tiles={}; grid=collections.defaultdict(list)
for node in doc['nodes']:
    assert set(node)<= {'name','mesh'}
    for part in doc['meshes'][node['mesh']]['primitives']:
        pos=read(part['attributes']['POSITION']);idx=[i[0] for i in read(part['indices'])]
        for t in range(0,len(idx),3):
            a,b,c=[pos[i] for i in idx[t:t+3]]
            det=(b[0]-a[0])*(c[2]-a[2])-(c[0]-a[0])*(b[2]-a[2])
            if abs(det)<1e-8:continue
            if det>0:b,c=c,b;det=-det
            tri=(a,b,c,det)
            for x in range(math.floor(min(a[0],b[0],c[0])/5),math.floor(max(a[0],b[0],c[0])/5)+1):
                for z in range(math.floor(min(a[2],b[2],c[2])/5),math.floor(max(a[2],b[2],c[2])/5)+1):grid[x,z].append(tri)
            x=math.floor((a[0]+b[0]+c[0])/96)*32;z=math.floor((a[2]+b[2]+c[2])/96)*32
            verts,indices=tiles.setdefault((x,z),({},[]))
            for p in (a,b,c):indices.append(verts.setdefault((p[0]-x,p[1],p[2]-z),len(verts)))
def ground(x,z,y):
    best=None
    for a,b,c,det in grid[math.floor(x/5),math.floor(z/5)]:
        u=((x-a[0])*(c[2]-a[2])-(z-a[2])*(c[0]-a[0]))/det
        v=((z-a[2])*(b[0]-a[0])-(x-a[0])*(b[2]-a[2]))/det
        if min(u,v,1-u-v)<-.0001:continue
        h=a[1]+u*(b[1]-a[1])+v*(c[1]-a[1])
        if abs(h-y)<1.1 and (best is None or abs(h-y)<abs(best-y)):best=h
    return best
path=route['centerline']; fx,_,fz=route['finish']['forward'];x,y,z=path[-1]
tail=[]
for s in range(2,151,2):
    px=x+fx*s;pz=z+fz*s;h=ground(px,pz,y)
    if h is None or any(ground(px+side*fz*1.6,pz-side*fx*1.6,h) is None for side in (-1,1)):break
    tail.append([px,h,pz]);y=h
print('runout',len(tail)*2)
path=[route['spawn']['position']]+path+tail
edges=[]
for i,p in enumerate(path):
    if i%2 and i!=len(path)-1:continue
    a=path[max(0,i-1)];b=path[min(len(path)-1,i+1)];dx=b[0]-a[0];dz=b[2]-a[2];l=math.hypot(dx,dz)
    if l<.01:continue
    pair=[]
    for side in (-1,1):
        last=p
        for n in range(1,29):
            w=.30*n;px=p[0]-side*dz/l*w;pz=p[2]+side*dx/l*w;h=ground(px,pz,p[1])
            if h is None:break
            last=[px,h,pz]
        pair.append([round(v,3) for v in last])
    edges.append(pair)
def pack(fmt,seq):return base64.b64encode(struct.pack('<'+str(len(seq))+fmt,*seq)).decode()
output=[]
for (x,z),(v,i) in tiles.items():
    assert len(v)<32767
    output.append([x,z,pack('f',[c for p in v for c in p]),pack('H',i)])
dest=Path('src/game/routes')
for name,data in [('town-surface',output),('town-edges',edges),('town',dict(route,runoutPath=tail))]:
    (dest/(name+'.json')).write_text(json.dumps(data,separators=(',',':')))
print(len(output),'tiles',len(edges),'pairs')
