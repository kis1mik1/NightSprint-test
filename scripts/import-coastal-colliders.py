"""Bake local collision shapes from the Work GLB, preserving chunk and instance transforms."""
from pathlib import Path
import base64, json, math, struct
base = Path('public/assets/coastal-sprint')
data = (base/'coastal.glb').read_bytes()
length, = struct.unpack_from('<I',data,12)
doc=json.loads(data[20:20+length]); raw=memoryview(data)[28+length:]
def read(i):
    a=doc['accessors'][i]; view=doc['bufferViews'][a['bufferView']]
    fmt=struct.Struct('<'+{'SCALAR':'','VEC3':'3','VEC4':'4'}[a['type']]+{5126:'f',5123:'H',5125:'I'}[a['componentType']])
    offset=view.get('byteOffset',0)+a.get('byteOffset',0)
    return [fmt.unpack_from(raw,offset+n*view.get('byteStride',fmt.size)) for n in range(a['count'])]
def packed(values,fmt):
    return base64.b64encode(struct.pack('<'+str(len(values))+fmt,*values)).decode()
def join_rails(panels):
    """Use one inclined face across adjacent, aligned modules so wheel arches cannot snag seams."""
    # Work places panels on both verges and overlaps their ends. Use the actual
    # mesh centre (the instance origin can be offset) and group by continuity.
    remaining=[]
    for panel in panels:
        x,y,z=panel[7:10]
        qy,qw=panel[4],panel[6]
        ax,az=1-2*qy*qy,-2*qy*qw
        box=panel.copy()
        box[:3]=[box[0]+x*ax-z*az,box[1]+y,box[2]+x*az+z*ax]
        box[7:10]=[0,0,0]
        remaining.append(box)
    while remaining:
        first=remaining.pop(0)
        qy,qw=first[4],first[6]
        ax,az=1-2*qy*qy,-2*qy*qw
        lo,hi=-first[10],first[10]
        group=[(0,first)]
        for box in remaining.copy():
            dx,dz=box[0]-first[0],box[2]-first[2]
            s=dx*ax+dz*az
            if (abs(dx*az-dz*ax)>.022 or abs(box[4]*qw-box[6]*qy)>.001
                or s-box[10]>hi+.07 or s+box[10]<lo-.07):
                continue
            near_s,near=min(group,key=lambda p:abs(p[0]-s))
            if abs(box[1]-near[1])>.16 or abs(box[11]-first[11])>.01 or abs(box[12]-first[12])>.01:
                continue
            group.append((s,box))
            lo,hi=min(lo,s-box[10]),max(hi,s+box[10])
            remaining.remove(box)
        if len(group)==1:
            yield first
            continue
        left,right=min(group,key=lambda p:p[0]),max(group,key=lambda p:p[0])
        span=right[0]-left[0]
        slope=(right[1][1]-left[1][1])/span if span>.01 else 0
        # Keep the exported grade at crests and changes of slope.
        if any(abs(box[1]-left[1][1]-(s-left[0])*slope)>.045 for s,box in group):
            yield from (box for _,box in group)
            continue
        mid=(lo+hi)/2
        half_angle=math.atan(slope)/2
        sn,cs=math.sin(half_angle),math.cos(half_angle)
        result=first.copy()
        result[:3]=[first[0]+ax*mid,left[1][1]+(mid-left[0])*slope,first[2]+az*mid]
        result[3:7]=[qy*sn,qy*cs,qw*sn,qw*cs]
        result[10]=(hi-lo)*math.hypot(1,slope)/2
        yield result
def trunks(mesh):
    bark=[p for p in mesh['primitives'] if any(s in doc['materials'][p['material']]['name'].lower() for s in ('bark','trunk'))]
    result=[]
    for primitive in bark:
        verts=read(primitive['attributes']['POSITION'])
        floor=min(v[1] for v in verts)
        clusters=[]
        for x,y,z in verts:
            if y>floor+.8:continue
            for group in clusters:
                if math.hypot(group[0][0]-x,group[0][2]-z)<1.9:break
            else:
                group=[];clusters.append(group)
            group.append((x,y,z))
        for group in clusters:
            x,y,z=[sum(v[i] for v in group)/len(group) for i in range(3)]
            if any(math.hypot(q[0][0]+.22-x,q[0][2]+.22-z)<1.2 for q in result):continue
            result.append(([x-.22,y,z-.22],[x+.22,y+3,z+.22]))
    return result
trunk_cache={}
chunks=[]
for node in doc['nodes']:
    if 'station' not in node.get('extras',{}):continue
    boxes=[]; fixtures=[]; faces=[]; points={}
    for child in node['children']:
        part=doc['nodes'][child]; mesh=doc['meshes'][part['mesh']];name=mesh['name']
        if name.startswith('Terrain_'):
            for prim in mesh['primitives']:
                mat=doc['materials'][prim['material']]['name']
                if mat not in {'Gravel_shoulder','Paving','Civil_concrete','Forest_floor','Fractured_schist'}:continue
                verts=read(prim['attributes']['POSITION'])
                for (idx,) in read(prim['indices']):faces.append(points.setdefault(verts[idx],len(points)))
            continue
        loose=name in ('BoulevardLamp','ExpressLamp','Yard_flood','busstop')
        tree=name in ('palm','cypress','cypress2','grove','othergrove')
        if tree:
            if name not in trunk_cache:trunk_cache[name]=trunks(mesh)
        elif name in ('QuayRail','Guardrail') or name.startswith(('Outcrop','Storefront','Container','building')) or name=='busstop' or name in ('Quay_bollard','Cargo_shed'):
            acc=[doc['accessors'][p['attributes']['POSITION']] for p in mesh['primitives']]
            low=[min(a['min'][k] for a in acc) for k in range(3)]
            high=[max(a['max'][k] for a in acc) for k in range(3)]
        elif name in ('BoulevardLamp','ExpressLamp','Yard_flood','Guide','Chevron') or name.startswith('Coastal_board_'):
            # Ground-level vertices locate both posts of a gantry and the actual lamp base.
            base=[v for prim in mesh['primitives'] for v in read(prim['attributes']['POSITION']) if v[1]<.5]
            groups=([v for v in base if v[0]<0],[v for v in base if v[0]>0]) if name=='Guide' else (base,)
            trunk_cache[name]=[([min(v[0] for v in g),0,min(v[2] for v in g)],
                               [max(v[0] for v in g),3,max(v[2] for v in g)]) for g in groups]
            tree=True
        else:continue
        attrs=part.get('extensions',{}).get('EXT_mesh_gpu_instancing',{}).get('attributes')
        instances=zip(read(attrs['TRANSLATION']),read(attrs['ROTATION']),read(attrs['SCALE'])) if attrs else [(part.get('translation',[0]*3),part.get('rotation',[0,0,0,1]),part.get('scale',[1]*3))]
        part_boxes=[]
        for instance,(pos,q,scale) in enumerate(instances):
            for low,high in (trunk_cache[name] if tree else [(low,high)]):
                center=[(a+b)*.5*s for a,b,s in zip(low,high,scale)]
                half=[max(.055,(b-a)*.5*abs(s)) for a,b,s in zip(low,high,scale)]
                if loose:
                    if name!='busstop':
                        height=max(doc['accessors'][prim['attributes']['POSITION']]['max'][1] for prim in mesh['primitives'])*scale[1]
                        center[1]=half[1]=height/2
                    fixtures.append(dict(node=part['name'],index=instance,kind='shelter' if name=='busstop' else 'lamp',
                        pose=[round(v,5) for v in [*pos,*q,*center,*half]]))
                else:part_boxes.append([round(v,5) for v in [*pos,*q,*center,*half]])
        # Tag metal contact surfaces for sparks and audio. The collision shape is unchanged.
        if name in ('Guardrail','QuayRail','Quay_bollard','BoulevardLamp','ExpressLamp','Yard_flood') or name.startswith('Container'):
            for box in part_boxes:box.append(1)
        boxes.extend(join_rails(part_boxes) if name=='Guardrail' else part_boxes)
    assert len(points)<32767
    chunks.append(dict(station=node['extras']['station'],origin=node['translation'],boxes=boxes,fixtures=fixtures,
                       xyz=packed([c for v in points for c in v],'f'),triangles=packed(faces,'H')))
Path('src/game/routes/coastal-colliders.json').write_text(json.dumps(chunks,separators=(',',':')))
print(len(chunks),'chunks',sum(len(c['boxes']) for c in chunks),'physical props')
