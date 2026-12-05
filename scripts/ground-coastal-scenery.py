"""Align scenery roots to the exported terrain triangles. Pass --apply to bake the placements."""
import collections
import json
import math
from pathlib import Path
import struct
import sys

path = Path('public/assets/coastal-sprint/coastal.glb')
packed = path.read_bytes()
size, = struct.unpack_from('<I', packed, 12)
doc = json.loads(packed[20:20+size])
raw = bytearray(packed[28+size:])
chunks = [n for n in doc['nodes'] if 'station' in n.get('extras', {})]

def accessor(index):
    a = doc['accessors'][index]
    view = doc['bufferViews'][a['bufferView']]
    fmt = struct.Struct('<' + {'SCALAR':'','VEC3':'3','VEC4':'4'}[a['type']] +
                        {5123:'H',5125:'I',5126:'f'}[a['componentType']])
    return a, fmt, view.get('byteOffset',0)+a.get('byteOffset',0), view.get('byteStride',fmt.size)

def read(index):
    a,fmt,offset,stride=accessor(index)
    return [fmt.unpack_from(raw, offset+i*stride) for i in range(a['count'])]

def write(index, values):
    a,fmt,offset,stride=accessor(index)
    for i, row in enumerate(values):
        fmt.pack_into(raw,offset+i*stride,*row)
    a.update(count=len(values),min=list(map(min,zip(*values))),max=list(map(max,zip(*values))))

def points(mesh):
    return [p for prim in mesh['primitives'] for p in read(prim['attributes']['POSITION'])]

grid=collections.defaultdict(list)
for chunk in chunks:
    ox,oy,oz=chunk['translation']
    for child in chunk['children']:
        mesh=doc['meshes'][doc['nodes'][child]['mesh']]
        if not mesh['name'].startswith('Terrain_'):continue
        for prim in mesh['primitives']:
            material=doc['materials'][prim['material']]['name']
            if material not in {'Forest_floor','Paving','Civil_concrete','Gravel_shoulder','Fractured_schist'}:continue
            verts=[(x+ox,y+oy,z+oz) for x,y,z in read(prim['attributes']['POSITION'])]
            ids=read(prim['indices'])
            for i in range(0,len(ids),3):
                a,b,c=[verts[ids[j][0]] for j in range(i,i+3)]
                ux,uz=b[0]-a[0],b[2]-a[2]
                vx,vz=c[0]-a[0],c[2]-a[2]
                det=ux*vz-uz*vx
                if abs(det)<.01:continue
                tri=(a,ux,uz,vx,vz,b[1]-a[1],c[1]-a[1],1/det)
                for ix in range(math.floor(min(a[0],b[0],c[0])/32),math.floor(max(a[0],b[0],c[0])/32)+1):
                    for iz in range(math.floor(min(a[2],b[2],c[2])/32),math.floor(max(a[2],b[2],c[2])/32)+1):
                        grid[ix,iz].append(tri)

def ground(x,z):
    heights=[]
    for a,ux,uz,vx,vz,uy,vy,inv in grid[math.floor(x/32),math.floor(z/32)]:
        dx,dz=x-a[0],z-a[2]
        u=(dx*vz-dz*vx)*inv
        v=(ux*dz-uz*dx)*inv
        if u>=-.00001 and v>=-.00001 and u+v<=1.00001:heights.append(a[1]+u*uy+v*vy)
    return max(heights,default=None)

def roots(mesh,category):
    if category=='tree':
        roots=[]
        for prim in mesh['primitives']:
            if not any(k in doc['materials'][prim['material']]['name'].lower() for k in ('bark','trunk')):continue
            vs=read(prim['attributes']['POSITION'])
            floor=min(v[1] for v in vs)
            clusters=[]
            for x,y,z in vs:
                if y>floor+.65:continue
                for cluster in clusters:
                    if math.hypot(x-cluster[0][0],z-cluster[0][2])<1.6:break
                else:
                    cluster=[];clusters.append(cluster)
                cluster.append((x,y,z))
            for cluster in clusters:
                roots.append((sum(v[0] for v in cluster)/len(cluster),min(v[1] for v in cluster),sum(v[2] for v in cluster)/len(cluster)))
        if roots:return roots
    vs=points(mesh);bottom=min(v[1] for v in vs);top=max(v[1] for v in vs)
    base=[v for v in vs if v[1]<=bottom+.18*(top-bottom)]
    x0,x1=min(v[0] for v in base),max(v[0] for v in base)
    z0,z1=min(v[2] for v in base),max(v[2] for v in base)
    return [((x0+x1)/2,bottom,(z0+z1)/2)]+[(x,bottom,z) for x in (x0,x1) for z in (z0,z1)]

stats=collections.defaultdict(collections.Counter)
cached={}
for chunk in chunks:
    ox,oy,oz=chunk['translation']
    for child in chunk['children'][:]:
        node=doc['nodes'][child];mesh=doc['meshes'][node['mesh']];name=mesh['name']
        if name in ('palm','cypress','cypress2','grove','othergrove'):category='tree'
        elif name=='green':category='planting'
        elif name.startswith('Outcrop'):category='rock'
        elif name.startswith(('building','Storefront')):category='building'
        else:continue
        if name not in cached:cached[name]=roots(mesh,category)
        attrs=node['extensions']['EXT_mesh_gpu_instancing']['attributes']
        ts,rs,ss=(read(attrs[k]) for k in ('TRANSLATION','ROTATION','SCALE'))
        keep=[];changed=False
        for i,((px,py,pz),(qx,qy,qz,qw),(sx,sy,sz)) in enumerate(zip(ts,rs,ss)):
            assert abs(qx)+abs(qz)<.001
            sample=[]
            for x,y,z in cached[name]:
                xx=x*sx;zz=z*sz
                h=ground(ox+px+(1-2*qy*qy)*xx+2*qy*qw*zz,oz+pz-2*qy*qw*xx+(1-2*qy*qy)*zz)
                if h is not None:sample.append(h-(oy+py+y*sy))
            stat=stats[category];stat['inspected']+=1
            # These canopies enter the surveyed driving volume once grounded.
            if (node['name'],round(px,3),round(pz,3)) in {('grove_036',-6.995,2.107),('grove_037',178.859,-74.360),('cypress2_036',146.685,66.684)}:
                stat['lane_intrusions_removed']+=1;changed=True;continue
            if not sample or (category=='tree' and (len(sample)<len(cached[name]) or max(sample)-min(sample)>4)):
                stat['unsupported_removed']+=1;changed=True;continue
            keep.append(i)
            # Plant every trunk of a clump; key rock bases into slopes and preserve natural outcrops.
            bounds=[doc['accessors'][p['attributes']['POSITION']] for p in mesh['primitives']]
            height=(max(a['max'][1] for a in bounds)-min(a['min'][1] for a in bounds))*sy
            if category=='rock':dy=sorted(sample)[len(sample)//4]-.34*height
            elif category=='tree':dy=min(sample)-min(1.7,.065*height)
            else:dy=min(0,min(sample)-.10)
            if abs(dy)>(.12 if category=='building' else .035):
                ts[i]=(px,py+dy,pz);stat['adjusted']+=1;changed=True
                stat['max_adjust_cm']=max(stat['max_adjust_cm'],round(abs(dy)*100))
        if not changed:continue
        if not keep:
            chunk['children'].remove(child);continue
        for k,values in zip(('TRANSLATION','ROTATION','SCALE'),(ts,rs,ss)):write(attrs[k],[values[i] for i in keep])
if '--apply' in sys.argv:
    scene=json.dumps(doc,separators=(',',':'),ensure_ascii=False).encode()
    scene+=b' '*(-len(scene)%4)
    path.write_bytes(struct.pack('<4sIIII',b'glTF',2,28+len(scene)+len(raw),len(scene),0x4e4f534a)+scene+struct.pack('<II',len(raw),0x004e4942)+raw)
print(json.dumps(stats))
