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
    i=0
    while i<len(panels):
        first=panels[i]
        qy,qw=first[4],first[6]
        ax,az=1-2*qy*qy,-2*qy*qw
        j=i+1
        while j<len(panels) and j-i<12:
            prev,cur=panels[j-1],panels[j]
            dx,dz=cur[0]-prev[0],cur[2]-prev[2]
            if (abs(abs(dx*ax+dz*az)-prev[10]-cur[10])>.07 or
                abs((cur[0]-first[0])*az-(cur[2]-first[2])*ax)>.018 or
                abs(cur[4]*qw-cur[6]*qy)>.001 or abs(cur[1]-prev[1])>.16):
                break
            j+=1
        last=panels[j-1]
        span=(last[0]-first[0])*ax+(last[2]-first[2])*az
        if abs(span)>1:
            slope=(last[1]-first[1])/span
            sin,cos=math.sin(math.atan(slope)/2),math.cos(math.atan(slope)/2)
            result=first.copy()
            result[:3]=[(a+b)/2 for a,b in zip(first[:3],last[:3])]
            result[3:7]=[qy*sin,qy*cos,qw*sin,qw*cos]
            result[10]=(abs(span)*math.hypot(1,slope)+first[10]+last[10])/2
            yield result
        else:yield first
        i=j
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
    boxes=[]; faces=[]; points={}
    for child in node['children']:
        part=doc['nodes'][child]; mesh=doc['meshes'][part['mesh']];name=mesh['name']
        if name.startswith('Terrain_'):
            for prim in mesh['primitives']:
                mat=doc['materials'][prim['material']]['name']
                if mat not in {'Gravel_shoulder','Paving','Civil_concrete','Forest_floor','Fractured_schist'}:continue
                verts=read(prim['attributes']['POSITION'])
                for (idx,) in read(prim['indices']):faces.append(points.setdefault(verts[idx],len(points)))
            continue
        tree=name in ('palm','cypress','cypress2','grove','othergrove')
        if tree:
            if name not in trunk_cache:trunk_cache[name]=trunks(mesh)
        elif name in ('QuayRail','Guardrail') or name.startswith(('Outcrop','Storefront','Container')) or name in ('Quay_bollard','Cargo_shed'):
            acc=[doc['accessors'][p['attributes']['POSITION']] for p in mesh['primitives']]
            low=[min(a['min'][k] for a in acc) for k in range(3)]
            high=[max(a['max'][k] for a in acc) for k in range(3)]
        elif name in ('BoulevardLamp','ExpressLamp','Yard_flood','Guide','Chevron') or name.startswith('Coastal_board_'):
            low=[-.12,0,-.12];high=[.12,3,.12]
        else:continue
        attrs=part.get('extensions',{}).get('EXT_mesh_gpu_instancing',{}).get('attributes')
        instances=zip(read(attrs['TRANSLATION']),read(attrs['ROTATION']),read(attrs['SCALE'])) if attrs else [(part.get('translation',[0]*3),part.get('rotation',[0,0,0,1]),part.get('scale',[1]*3))]
        part_boxes=[]
        for pos,q,scale in instances:
            for low,high in (trunk_cache[name] if tree else [(low,high)]):
                center=[(a+b)*.5*s for a,b,s in zip(low,high,scale)]
                half=[max(.055,(b-a)*.5*abs(s)) for a,b,s in zip(low,high,scale)]
                part_boxes.append([round(v,5) for v in [*pos,*q,*center,*half]])
        # Tag metal contact surfaces for sparks and audio. The collision shape is unchanged.
        if name in ('Guardrail','QuayRail','Quay_bollard','BoulevardLamp','ExpressLamp','Yard_flood') or name.startswith('Container'):
            for box in part_boxes:box.append(1)
        boxes.extend(join_rails(part_boxes) if name=='Guardrail' else part_boxes)
    assert len(points)<32767
    chunks.append(dict(station=node['extras']['station'],origin=node['translation'],boxes=boxes,
                       xyz=packed([c for v in points for c in v],'f'),triangles=packed(faces,'H')))
Path('src/game/routes/coastal-colliders.json').write_text(json.dumps(chunks,separators=(',',':')))
print(len(chunks),'chunks',sum(len(c['boxes']) for c in chunks),'physical props')
