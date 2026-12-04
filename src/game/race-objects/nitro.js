import * as T from 'three'

// Model-local metres, +Z is the tail. Attach once to the model root at ground height.
export const outlets = {
  selva: [
    [-0.62, 0.35, 1.98],
    [0.62, 0.35, 1.98]
  ],
  'vector-rs': [
    [-0.72, 0.24, 1.99],
    [0.72, 0.24, 1.99]
  ]
}
export function createExhaust(model, noise, flame) {
  const root = new T.Group()
  noise.wrapS = noise.wrapT = T.RepeatWrapping
  const uniforms = {
    t: { value: 0 },
    gain: { value: 0 },
    noiseMap: { value: noise },
    flameMap: { value: flame ?? noise }
  }
  const mat = new T.ShaderMaterial({
    uniforms,
    transparent: true,
    blending: T.AdditiveBlending,
    depthWrite: false,
    side: T.DoubleSide,
    vertexShader: `varying vec2 v;void main(){v=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}`,
    fragmentShader: `uniform float t,gain;uniform sampler2D noiseMap,flameMap;varying vec2 v;
    void main(){float s=v.x;float n=texture2D(noiseMap,vec2(s*1.6-t*2.,v.y*.72+t*.13)).r;
    float r=abs(v.y*2.-1.+(n-.5)*.27*s);float width=(1.-pow(s,.74))*(.62+n*.53);
    float profile=1.-smoothstep(width*.18,width+.01,r);
    float tail=1.-smoothstep(.38+n*.21,1.,s);
    float core=exp(-r*7.)*(1.-smoothstep(.05,.58,s));
    vec3 col=mix(vec3(.22,.40,1.8),vec3(1.7,.35,.08),smoothstep(.40,.98,s));
    col=mix(col,vec3(1.55,1.60,1.85),core);
    gl_FragColor=vec4(col,profile*tail*gain*(.53+.47*n)*(.60+.40*texture2D(flameMap,vec2(v.y,s)).a));}`
  })
  const geo = new T.BufferGeometry()
  geo.setAttribute(
    'position',
    new T.Float32BufferAttribute([-0.085, 0, 0, 0.085, 0, 0, -0.085, 0, 0.7, 0.085, 0, 0.7], 3)
  )
  geo.setAttribute('uv', new T.Float32BufferAttribute([0, 0, 0, 1, 1, 0, 1, 1], 2))
  geo.setIndex([0, 1, 2, 2, 1, 3])
  for (const p of outlets[model]) {
    const socket = new T.Group()
    socket.position.fromArray(p)
    for (const r of [0.22, 1.77]) {
      const fin = new T.Mesh(geo, mat)
      fin.rotation.z = r
      fin.frustumCulled = false
      socket.add(fin)
    }
    root.add(socket)
  }
  function update(seconds, amount, reduced = false) {
    const a = Math.max(0, Math.min(1, amount))
    root.visible = a > 0.015
    uniforms.t.value = seconds
    uniforms.gain.value = a * (reduced ? 0.45 : 1)
    for (const socket of root.children)
      socket.scale.z = (0.4 + 0.6 * a) * (reduced ? 0.65 : 1) * (0.93 + 0.07 * Math.sin(seconds * 28))
  }
  update(0, 0)
  return {
    root,
    update,
    dispose() {
      geo.dispose()
      mat.dispose()
    }
  }
}
