import * as THREE from 'three';
import {batchStreetFurniture} from './static-batches.mjs';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { EXRLoader } from 'three/addons/loaders/EXRLoader.js';
import { Reflector } from 'three/addons/objects/Reflector.js';

export const reviewStations = [577,3460,8170,10355];

function reflectionSurface(material, water) {
  const probe = new Reflector(new THREE.PlaneGeometry(1,1), {textureWidth:water?384:512,textureHeight:water?216:288,multisample:0,clipBias:.001});
  const textureMatrix = {value:new THREE.Matrix4()}, time = {value:0};
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms,{coastalMirror:{value:probe.getRenderTarget().texture},coastalProjection:textureMatrix,coastalTime:time});
    shader.vertexShader = 'varying vec3 coastWorld;\n'+shader.vertexShader.replace('#include <project_vertex>','#include <project_vertex>\ncoastWorld=(modelMatrix*vec4(transformed,1.)).xyz;');
    shader.fragmentShader = 'varying vec3 coastWorld; uniform sampler2D coastalMirror; uniform mat4 coastalProjection; uniform float coastalTime;\n'+shader.fragmentShader.replace('#include <opaque_fragment>', `
      vec4 projected=coastalProjection*vec4(coastWorld,1.0);
      vec2 uvMirror=projected.xy/max(.001,projected.w);
      float fresnel=pow(1.0-clamp(normalize(cameraPosition-coastWorld).y,0.,1.),3.);
      ${water ? `float ripples=sin(coastWorld.x*.82+coastWorld.z*1.14+coastalTime)*.52+sin(coastWorld.x*2.7-coastWorld.z*1.65+coastalTime*1.6)*.3;
      uvMirror+=vec2(.0029*ripples,.012*ripples+.0032*sin(coastWorld.z*4.+coastalTime));
      vec3 reflection=texture2D(coastalMirror,clamp(uvMirror,.002,.998)).rgb;
      outgoingLight=mix(outgoingLight*.54,reflection,(.50+.32*fresnel)*step(.001,projected.w)*smoothstep(0.,.04,min(min(uvMirror.x,uvMirror.y),min(1.-uvMirror.x,1.-uvMirror.y))))+vec3(.002,.008,.012)*(1.+ripples*.42); ` :
      `float relief=texture2D(normalMap,vNormalMapUv).g-.5;
      float patches=texture2D(roughnessMap,vRoughnessMapUv*.113+vec2(.29,.71)).g;
      float wet=clamp(.93-.55*roughnessFactor-.37*patches,0.,1.);
      uvMirror+=vec2(relief*.011,relief*.027);
      vec2 spread=vec2(.002,.006)*(.5+roughnessFactor);
      vec2 uv=clamp(uvMirror,.015,.985);
      vec3 reflection=.36*texture2D(coastalMirror,uv).rgb
        +.16*(texture2D(coastalMirror,uv+spread).rgb+texture2D(coastalMirror,uv-spread).rgb
        +texture2D(coastalMirror,uv+vec2(spread.x,-spread.y)).rgb+texture2D(coastalMirror,uv+vec2(-spread.x,spread.y)).rgb);
      float micro=texture2D(roughnessMap,vRoughnessMapUv).g;
      outgoingLight*=.92+.19*patches;
      outgoingLight+=vec3(.012,.016,.024)*(.40+.84*micro);
      vec2 margin=min(uvMirror,1.-uvMirror);
      float valid=smoothstep(.002,.055,min(margin.x,margin.y))*step(.001,projected.w);
      outgoingLight=mix(outgoingLight,reflection,.23*wet*fresnel*valid); `}
      #include <opaque_fragment>`);
  };
  material.customProgramCacheKey=()=>water?'coastal-water-1':'coastal-road-1';
  return {probe,textureMatrix,time};
}

function shopLighting(material, window) {
  material.onBeforeCompile=shader=>{
    shader.vertexShader='attribute vec3 roomPosition; varying vec3 roomP;\n'+shader.vertexShader.replace('#include <project_vertex>','#include <project_vertex>\nroomP=roomPosition;');
    shader.fragmentShader='varying vec3 roomP;\n'+shader.fragmentShader.replace('#include <emissivemap_fragment>',window?
    `#include <emissivemap_fragment>
    float bay=floor((roomP.x+6.15)/2.46),floorN=floor((roomP.y-4.78)/2.85);
    float style=fract(sin(dot(vec2(bay,floorN),vec2(17.31,73.43)))*38591.38);
    vec2 uv=fract(vec2((roomP.x+6.15)/2.46,(roomP.y-4.78)/2.85));
    float stripe=uv.y*26.;
    float blinds=1.-.45*step(.5,style)*smoothstep(.42,.75,uv.y)*mix(smoothstep(.23,.66,fract(stripe)),.5,smoothstep(.12,.55,fwidth(stripe)));
    float curtain=.32+.68*smoothstep(.04,.31,uv.x)*(1.-smoothstep(.86,1.,uv.x));
    float shade=blinds*curtain*(.49+.51*smoothstep(.21,.82,uv.y))*(.84+.16*cos(uv.x*38.+style));
    totalEmissiveRadiance*=shade*mix(vec3(.78,.89,1.14),vec3(1.13,.91,.72),style);` :
    `#include <emissivemap_fragment>
    float x=mod(roomP.x+1.6,3.3)-1.65;
    float bulb=exp(-abs(x)*(.64+.46*clamp(roomP.y,0.,3.)))*exp(-abs(roomP.y-2.9)*.74);
    totalEmissiveRadiance+=vec3(.34,.136,.038)*bulb*(.52+.48*step(.45,roomP.z));`);
  };
  material.customProgramCacheKey=()=>window?'window-dressing':'shop-bounce';
}
function lightWindows(material) {
  material.onBeforeCompile=shader=>{
    shader.vertexShader='varying vec3 facadeP; varying vec3 facadeN;\n'+shader.vertexShader.replace('#include <project_vertex>','#include <project_vertex>\nfacadeP=position; facadeN=normal;');
    shader.fragmentShader='varying vec3 facadeP; varying vec3 facadeN;\n'+shader.fragmentShader.replace('#include <emissivemap_fragment>',`#include <emissivemap_fragment>
    vec2 grid=vec2((abs(facadeN.x)>abs(facadeN.z)?facadeP.z:facadeP.x)/2.75,facadeP.y/3.1);
    vec2 f=fract(grid),cell=floor(grid);
    float random=fract(sin(dot(cell,vec2(13.71,79.43)))*12743.216);
    vec2 aa=max(fwidth(grid),vec2(.014));
    float glow=smoothstep(.15-aa.x,.15+aa.x,f.x)*(1.-smoothstep(.76-aa.x,.76+aa.x,f.x))*smoothstep(.26-aa.y,.26+aa.y,f.y)*(1.-smoothstep(.65-aa.y,.65+aa.y,f.y));
    totalEmissiveRadiance+=glow*step(.49,random)*step(abs(facadeN.y),.4)*mix(vec3(.25,.37,.45),vec3(.71,.43,.20),fract(random*14.));`);
  };
  material.customProgramCacheKey=()=>'coastal-windows-1';
}

export async function loadCoastal({scene,renderer,baseURL,read}) {
  const load = read ?? (async name=>{
    const response=await fetch(new URL(name,baseURL));
    if(!response.ok)throw Error('Failed to load '+name+' ('+response.status+')');
    return response.arrayBuffer();
  });
  const [binary,exr,routeJSON,lampJSON,trafficGLB]=await Promise.all(['coastal.glb','lighting/vignaioli_night_2k.exr','route/survey.json','lights.json','port-commuter.glb'].map(load));
  const gltf=await new GLTFLoader().parseAsync(binary,'');
  const root=gltf.scene,route=JSON.parse(new TextDecoder().decode(routeJSON)),lamps=JSON.parse(new TextDecoder().decode(lampJSON));
  const hdr=new EXRLoader().setDataType(THREE.FloatType).createDataTexture(exr);hdr.mapping=THREE.EquirectangularReflectionMapping;
  const before={environment:scene.environment,environmentIntensity:scene.environmentIntensity,background:scene.background,fog:scene.fog};
  scene.environment=hdr;scene.environmentIntensity=.016;scene.background=new THREE.Color(0x243b57);scene.fog=new THREE.FogExp2(0x1b2c43,.0021);
  const rig=new THREE.Group();scene.add(root,rig);
  const hemi=new THREE.HemisphereLight(0xc0d9fc,0x323542,.27),moon=new THREE.DirectionalLight(0x98baf0,.28);
  moon.position.set(-56,43,-38);rig.add(hemi,moon);
  const lampPool=Array.from({length:8},()=>{
    const p=new THREE.PointLight(0xffcc88,0,49,2);rig.add(p);return p;
  });
  const sky=new THREE.Mesh(new THREE.SphereGeometry(1950,36,20),new THREE.ShaderMaterial({
    side:THREE.BackSide,depthWrite:false,vertexShader:'varying vec3 dir; void main(){dir=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader:`varying vec3 dir;
      float hash(vec2 p){return fract(sin(dot(p,vec2(117.3,219.7)))*41864.5);}
      float noise(vec2 p){vec2 i=floor(p);vec2 f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);}
      void main(){vec3 v=normalize(dir);float h=max(0.,v.y);
        vec2 p=v.xz/max(.13,h+.06);float cloud=noise(p*1.7)*.51+noise(p*3.4)*.3+noise(p*7.4)*.19;
        vec3 c=mix(vec3(.023,.042,.073),vec3(.002,.008,.026),smoothstep(.0,.56,h))+(cloud-.5)*vec3(.013,.019,.027);
        float angle=atan(v.z,v.x);float hills=.017+.031*noise(vec2(cos(angle)*9.,sin(angle)*9.))+.022*noise(vec2(cos(angle)*18.,sin(angle)*18.));
        c=mix(vec3(.018,.029,.045),c,smoothstep(hills-.004,hills+.003,v.y));
        float m=dot(v,normalize(vec3(.69,.26,-.67)));c+=vec3(.77,.85,1.)*smoothstep(.99995,.999992,m)+vec3(.072,.083,.105)*pow(max(0.,m),210.);
        gl_FragColor=vec4(c,1.);
        #include <colorspace_fragment>
      }`
  }));sky.renderOrder=-5;rig.add(sky);
  const chunks=root.children.filter(ch=>ch.userData.station!==undefined);
  const skins=new Set(),surfaceMeshes=[],mirrors={};
  const mirrorMaterial=/body|glass|glaz|plaster|masonry|lit_window|practical|forest_floor|foliage|leaves|schist|container_|harbour_crane|concrete|banner|stone_wall/i;
  root.traverse(n=>{
    if(!n.isMesh)return;
    if(mirrorMaterial.test(n.material.name))n.layers.enable(1);
    const m=n.material;
    if(m.name==='Wet_Asphalt'||m.name==='Bay_water')surfaceMeshes.push(n);
    if(m.name.startsWith('Lit_window_') || m.name==='Shop_plaster' || m.name==='Oak')n.geometry.setAttribute('roomPosition',n.geometry.attributes.position);
    if(skins.has(m))return;
    skins.add(m);
    for(const t of ['map','normalMap','roughnessMap'])if(m[t])m[t].anisotropy=Math.min(8,renderer.capabilities.getMaxAnisotropy());
    if(m.name==='Wet_Asphalt'){m.envMap=hdr;m.envMapIntensity=.010;m.color.multiplyScalar(.77);m.normalScale.set(.43,.43);mirrors.road=reflectionSurface(m,false)}
    if(m.name==='Bay_water'){m.color.setRGB(.012,.035,.051);m.metalness=.22;mirrors.water=reflectionSurface(m,true)}
    if(/glass_block|block.*glass|hotel_glass|ap_glass|sky.*glass|skyevo|skyscrapperpoly/i.test(m.name))lightWindows(m);
    if(m.name.startsWith('Lit_window_'))shopLighting(m,true);
    if(m.name==='Shop_plaster'||m.name==='Oak')shopLighting(m,false);
    if(m.name==='Warm_practical'||m.name==='Cool_practical')m.emissiveIntensity=1.65;
  });
  for(const m of skins){
    if(m.transparent || /Wet_Asphalt|Bay_water|Centreline|marking|Forest_floor|Gravel_shoulder|Paving|Civil_concrete|Fractured_schist/i.test(m.name))continue;
    const beforeCompile=m.onBeforeCompile.bind(m),cacheKey=m.customProgramCacheKey();
    m.onBeforeCompile=(shader,context)=>{
      beforeCompile(shader,context);
      shader.vertexShader='varying float coastalDepth;\n'+shader.vertexShader.replace('#include <project_vertex>','#include <project_vertex>\ncoastalDepth=length(mvPosition.xyz);');
      shader.fragmentShader='varying float coastalDepth;\n'+shader.fragmentShader.replace('#include <dithering_fragment>',
        'float coverage=1.-smoothstep(440.,555.,coastalDepth); float threshold=fract(52.9829189*fract(dot(floor(gl_FragCoord.xy),vec2(.06711056,.00583715)))); if(coverage<=threshold) discard;\n#include <dithering_fragment>');
    };
    m.customProgramCacheKey=()=>cacheKey+'-coastal-distance';
  }
  const retiredGeometry=batchStreetFurniture(root,chunks);
  // Distant models share their original vertex attributes and switch only the index buffer.
  const lowByGeometry=new Map(),swaps=[];
  for(const chunk of chunks)chunk.traverse(n=>{
    const near=n.geometry,id=near?.userData.coastalLod;
    if(id===undefined)return;
    if(!lowByGeometry.has(near)){
      const withIndex=async indexId=>{
        const index=await gltf.parser.getDependency('accessor',indexId);
        const mesh=new THREE.BufferGeometry();
        for(const [key,attr] of Object.entries(near.attributes))mesh.setAttribute(key,attr);
        mesh.setIndex(index);mesh.boundingSphere=near.boundingSphere;mesh.boundingBox=near.boundingBox;
        return mesh;
      };
      lowByGeometry.set(near,Promise.all([
        near.userData.coastalMid===undefined?near:withIndex(near.userData.coastalMid),withIndex(id)
      ]));
    }
    swaps.push({n,near,chunk});
  });
  const lods=new Map(await Promise.all([...lowByGeometry].map(async([mesh,p])=>[mesh,await p])));
  root.updateMatrixWorld(true);
  for(const item of swaps)item.box=new THREE.Box3().setFromObject(item.n);
  const visibilityCells=chunks.map(node=>({node,box:new THREE.Box3().setFromObject(node),details:swaps.filter(item=>item.chunk===node),distance:0}));
  // Draw complementary, opaque pixel masks only inside a transition band.
  // Both meshes use the same instance and vertex attributes on the GPU.
  const blendMaterials=new Set();
  function coverageMaterial(source,incoming){
    const material=source.clone();
    const cache=source.customProgramCacheKey();
    material.onBeforeCompile=(shader,context)=>{
      source.onBeforeCompile(shader,context);
      shader.fragmentShader=shader.fragmentShader.replace('#include <clipping_planes_fragment>',
        '#include <clipping_planes_fragment>\nfloat sampleLOD=fract(52.9829189*fract(dot(floor(gl_FragCoord.xy),vec2(.06711056,.00583715)))); if(sampleLOD'+(incoming?'>=':'<')+'opacity) discard;');
    };
    material.customProgramCacheKey=()=>cache+'-lod-'+Number(incoming);
    blendMaterials.add(material);
    return material;
  }
  for(const item of swaps){
    const n=item.n, twin=n.clone(false);
    if(n.isInstancedMesh){twin.instanceMatrix=n.instanceMatrix;twin.instanceColor=n.instanceColor;}
    item.base=n.material;
    item.outgoing=coverageMaterial(n.material,false);
    twin.material=coverageMaterial(n.material,true);twin.castShadow=false;twin.visible=false;
    n.parent.add(twin);item.twin=twin;
  }
  function updateDetail(item,distance){
    const levels=lods.get(item.near);
    const inner=distance<190;
    const start=inner?96:232,end=inner?126:268;
    const high=inner?item.near:levels[0],low=inner?levels[0]:levels[1];
    const blend=THREE.MathUtils.smoothstep(distance,start,end);
    const overlap=high!==low && blend>0 && blend<1;
    item.n.geometry=blend===1?low:high;
    item.n.material=overlap?item.outgoing:item.base;
    item.twin.visible=overlap;
    if(overlap){
      item.twin.geometry=low;
      item.outgoing.opacity=item.twin.material.opacity=blend;
    }
  }
  const bulbs=new THREE.BufferGeometry(),bulbPositions=[],bulbColours=[];
  for(const [t,x,y,z,kind] of lamps){bulbPositions.push(x,y-.22,z);bulbColours.push(...(kind===2?[.68,.78,1.]:kind===3?[.9,.63,.36]:[1.,.62,.29]))}
  bulbs.setAttribute('position',new THREE.Float32BufferAttribute(bulbPositions,3));
  bulbs.setAttribute('color',new THREE.Float32BufferAttribute(bulbColours,3));
  const glow=new THREE.Points(bulbs,new THREE.ShaderMaterial({vertexColors:true,transparent:true,depthWrite:false,blending:THREE.AdditiveBlending,
    vertexShader:'varying vec3 tint;void main(){tint=color;vec4 p=modelViewMatrix*vec4(position,1.);gl_Position=projectionMatrix*p;gl_PointSize=clamp(680./max(5.,-p.z),2.,24.);}',
    fragmentShader:'varying vec3 tint;void main(){float r=length(gl_PointCoord-.5)*2.;float a=exp(-r*8.)*.30+exp(-r*r*15.)*.12+exp(-r*r*175.)*.55;gl_FragColor=vec4(tint,a*(1.-smoothstep(.76,1.,r)));}'}));
  glow.frustumCulled=false;rig.add(glow);
  const rows=route.rows;
  function sample(m){
    let lo=0,hi=rows.length-1;
    while(lo+1<hi){const j=(lo+hi)>>1;if(rows[j][0]<=m)lo=j;else hi=j}
    const a=rows[lo],b=rows[hi],k=THREE.MathUtils.clamp((m-a[0])/(b[0]-a[0]),0,1);
    return a.map((v,i)=>v+(b[i]-v)*k);
  }
  function position(m,right=0,height=0){
    const r=sample(m);return new THREE.Vector3(r[1]+Math.sin(r[4])*right,r[2]+height,r[3]+Math.cos(r[4])*right);
  }
  // Cross traffic travels only on the four independent bridge decks.
  const bridges=[2960,3590,4750,5710].map(station=>{
    const row=sample(station);
    return {station,origin:new THREE.Vector3(...row.slice(1,4)),angle:row[4]+Math.PI/2+.16};
  });
  const commuter=(await new GLTFLoader().parseAsync(trafficGLB,'')).scene;
  const traffic=[commuter,commuter.clone(true)];
  const trafficGeometry=new Set();
  for(const car of traffic){
    car.traverse(n=>{if(n.isMesh){skins.add(n.material);trafficGeometry.add(n.geometry)}});
    rig.add(car);
  }
  function updateTraffic(station,seconds){
    const bridge=bridges.reduce((a,b)=>Math.abs(a.station-station)<Math.abs(b.station-station)?a:b);
    for(const [i,car] of traffic.entries()){
      car.visible=Math.abs(bridge.station-station)<325;
      if(!car.visible)continue;
      const direction=i===0?1:-1;
      const x=direction*((seconds*(i===0?12:9)+bridge.station*.19+i*135)%288-144);
      const side=direction*2.08;
      const height=Math.abs(x)<=59.5?9.75:9.57-(Math.abs(x)-59.5)*.095;
      car.position.set(x*Math.cos(bridge.angle)+side*Math.sin(bridge.angle),height,
        -x*Math.sin(bridge.angle)+side*Math.cos(bridge.angle)).add(bridge.origin);
      car.rotation.order='YXZ';
      car.rotation.y=bridge.angle-direction*Math.PI/2;
      car.rotation.x=Math.abs(x)<=59.5?0:-direction*Math.sign(x)*Math.atan(.095);
      // The access ramps dip below the yard horizon at their ends.
      car.scale.setScalar(THREE.MathUtils.smoothstep(144-Math.abs(x),0,13));
    }
  }
  const normal=new THREE.Vector3(),forward=new THREE.Vector3(),inverse=new THREE.Matrix4();
  root.updateMatrixWorld(true);
  root.traverse(n=>{n.matrixAutoUpdate=false;n.matrixWorldAutoUpdate=false});
  rig.traverse(n=>n.layers.enable(1));
  // Work supplies an immutable, world-aligned environment. Dynamic lights, the
  // car and camera live outside this root. Avoid walking it for each mirror pass.
  root.updateMatrixWorld=()=>{};
  let lastStation=Infinity,lastRoad=-Infinity,lastWater=-Infinity;
  function update(camera,station,seconds=0,{reflections=true,range=540}={}){
    const r=sample(station);
    updateTraffic(station,seconds);
    const moved=Math.abs(station-lastStation);
    if(moved>3){
    lastStation=station;
    for(const cell of visibilityCells){
      cell.distance=cell.box.distanceToPoint(camera.position);
      cell.node.visible=cell.distance<range+25;
      if(cell.node.visible)for(const item of cell.details)updateDetail(item,item.box.distanceToPoint(camera.position));
    }
    const distance=l=>Math.hypot(l[1]-camera.position.x,l[3]-camera.position.z);
    const nearest=lamps.filter(l=>Math.abs(l[0]-station)<120).sort((a,b)=>distance(a)-distance(b));
    const radius=Math.min(48,nearest[8]?distance(nearest[8]):48);
    lampPool.forEach((p,i)=>{
      const l=nearest[i];
      if(!l){p.intensity=0;return}
      const fade=1-THREE.MathUtils.smoothstep(distance(l),radius*.62,radius);
      p.intensity=(l[4]===2?220:l[4]===3?15:l[4]===4?72:245)*fade;
      p.position.set(l[1],l[2],l[3]);p.color.setHex(l[4]===0?0xffce96:l[4]===1?0xffddaa:l[4]===2?0xa9d2fa:0xffc28a);
    });
    }
    sky.position.copy(camera.position);camera.updateMatrixWorld();
    const now=performance.now();
    const waterDue=station>=9000 && now-lastWater>=1000/20;
    const roadDue=now-lastRoad>=1000/30;
    if(reflections && (roadDue || waterDue)){
      // Never render both full secondary views in the same display frame.
      const water=waterDue && (!roadDue || now-lastWater>1.5*(now-lastRoad));
      const name=water?'water':'road',ref=mirrors[name];
      if(!ref)return;
      if(water)lastWater=now;else lastRoad=now;
      const visibility=surfaceMeshes.map(o=>o.visible);
      for(const o of surfaceMeshes)o.visible=false;
      const distant=visibilityCells.filter(cell=>cell.node.visible && cell.distance>(water?350:185));
      for(const cell of distant)cell.node.visible=false;
      try{
          ref.probe.getReflectionCamera(camera).layers.set(1);
          const p=ref.probe;ref.time.value=seconds;
          p.position.set(r[1],name==='water'?1.10:r[2],r[3]);
          normal.set(0,1,0);
          if(name==='road'){forward.subVectors(position(station+2),position(station-2));if(forward.lengthSq()>0)normal.crossVectors(new THREE.Vector3(Math.sin(r[4]),0,Math.cos(r[4])),forward).normalize()}
          p.quaternion.setFromUnitVectors(new THREE.Vector3(0,0,1),normal);
          p.updateMatrixWorld();p.onBeforeRender(renderer,scene,camera);
          ref.textureMatrix.value.copy(p.material.uniforms.textureMatrix.value).multiply(inverse.copy(p.matrixWorld).invert());
      }finally{
        for(const cell of distant)cell.node.visible=true;
        surfaceMeshes.forEach((n,i)=>n.visible=visibility[i]);
      }
    }
  }
  function dispose(){
    scene.remove(root,rig);Object.assign(scene,before);
    const textures=new Set(),geometries=new Set([...retiredGeometry,...trafficGeometry]);root.traverse(n=>{if(n.isMesh){geometries.add(n.geometry);if(n.isInstancedMesh)n.dispose()}});
    for(const material of blendMaterials)material.dispose();
    for(const m of skins){for(const v of Object.values(m))if(v?.isTexture)textures.add(v);m.dispose()}
    for(const [hi,levels] of lods){geometries.add(hi);for(const g of levels)geometries.add(g)}
    bulbs.dispose();glow.material.dispose();
    for(const t of textures){t.dispose();t.source?.data?.close?.()}
    for(const g of geometries)g.dispose();
    for(const {probe} of Object.values(mirrors)){probe.geometry.dispose();probe.dispose()}
    sky.geometry.dispose();sky.material.dispose();hdr.dispose();
  }
  async function warm(camera){
    const target=new THREE.WebGLRenderTarget(2,2,{type:THREE.HalfFloatType});
    const oldTarget=renderer.getRenderTarget(), flags=[], ranges=new Map();
    const textures=new Set();
    for(const material of skins)for(const value of Object.values(material))if(value?.isTexture)textures.add(value);
    function primeGeometry(g){
      if(ranges.has(g))return;
      ranges.set(g,{...g.drawRange});
      if(!g.boundingSphere)g.computeBoundingSphere();
      g.setDrawRange(g.drawRange.start,Math.min(3,g.drawRange.count));
    }
    try{
      for(const t of textures)renderer.initTexture(t);
      root.traverse(n=>{
        if(!n.isMesh)return;
        flags.push([n,n.frustumCulled]);n.frustumCulled=false;
        if(n.isInstancedMesh && !n.boundingSphere)n.computeBoundingSphere();
        primeGeometry(n.geometry);
      });
      for(const levels of lods.values())for(const g of levels)primeGeometry(g);
      // compileAsync prepares programs only. Bind every actual instance attribute,
      // both index buffers and each texture before starting the countdown.
      renderer.setRenderTarget(target);
      await renderer.compileAsync(scene,camera);
      renderer.render(scene,camera);
      for(const item of swaps){item.twin.visible=true;item.n.material=item.outgoing;}
      for(const index of [0,1]){
        for(const item of swaps)item.n.geometry=lods.get(item.near)[index];
        renderer.render(scene,camera);
      }
    }finally{
      for(const [g,r] of ranges)g.setDrawRange(r.start,r.count);
      for(const [n,f] of flags)n.frustumCulled=f;
      for(const item of swaps){item.n.geometry=item.near;item.n.material=item.base;item.twin.visible=false;}
      renderer.setRenderTarget(oldTarget);target.dispose();
    }
  }
  function addRoadApron(mesh){
    root.add(mesh);
    // All recipients of the road reflection must be hidden during the probe pass.
    surfaceMeshes.push(mesh);
  }
  return {root,route,sample,position,update,warm,addRoadApron,dispose};
}
