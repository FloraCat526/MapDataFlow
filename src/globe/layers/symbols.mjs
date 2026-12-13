// One GPU draw per point set, including the halo and rings. Radius is in CSS pixels.
// Radius and hit area stay tied to the measurement. A breathing envelope and changing
// reflections sit on top of that disc, without displacing the geographic anchor.
const globePointVertex = `
  attribute vec3 tint;
  attribute float radius;
  attribute float strength;
  attribute float phase;
  uniform float globeRadius;
  uniform float pixelRatio;
  uniform float padding;
  uniform float progress;
  uniform float breathIntensity;
  varying vec2 reflection;
  varying float breath;
  varying vec3 rgb;
  varying float core;
  varying float size;
  varying float energy;
  varying float offset;
  void main(){
    rgb=tint;
    // Test the center against the horizon, not each sprite pixel against curved depth.
    vec4 eye=modelViewMatrix*vec4(position,1.);
    vec3 normal=normalize(mat3(modelViewMatrix)*position);
    float horizon=sqrt(max(0.,1.-globeRadius*globeRadius/dot(position,position)));
    energy=strength*smoothstep(-.004,.21,horizon-dot(normal,normalize(eye.xyz)));
    core=radius;
    float angle=6.2831853*(progress+phase);
    reflection=breathIntensity*vec2(cos(angle),sin(angle));
    breath=.5+.5*reflection.x;
    offset=phase;
    size=radius+padding;
    gl_Position=projectionMatrix*eye;
    gl_PointSize=2.*size*pixelRatio;
  }
`;
const globePointFragment = `
  varying vec3 rgb;
  varying float core;
  varying float size;
  varying float energy;
  varying float offset;
  uniform float opacity;
  uniform float stroke;
  uniform vec3 border;
  uniform float halo;
  uniform float power;
  uniform float decay;
  uniform vec3 glowTint;
  uniform float progress;
  uniform float ringSpan;
  uniform float ringCount;
  uniform float breathIntensity;
  uniform bool bubble;
  varying vec2 reflection;
  varying float breath;
  void main(){
    vec2 local=(gl_PointCoord*2.-1.)*size;
    float d=length(local);
    float edge=d-core;
    float fill=1.-smoothstep(-.55,.55,edge);
    float outline=stroke>0.?max(0.,1.-smoothstep(stroke-.5,stroke+.5,edge)-fill):0.;
    float reach=halo*(1.-.62*breathIntensity*(1.-breath));
    float light=reach>0.?power*(1.+reflection.x*.66)*pow(clamp(1.-max(0.,edge)/reach,0.,1.),decay):0.;
    vec3 ink=rgb;
    float coverage=1.;
    if(bubble){
      vec2 uv=local/max(.5,core);
      float r=clamp(length(uv),0.,1.);
      float rim=smoothstep(.66,1.,r);
      // A drifting, soft specular highlight and a faint meniscus surround the fixed rim.
      vec2 sun=uv-vec2(-.28,-.34)-reflection*.23;
      float gleam=exp(-11.*dot(sun,sun));
      float luster=exp(-3.*pow(abs(r-(.35+.5*breath)),2.));
      ink=mix(rgb*(.78+.38*luster),vec3(1.),.74*gleam+.2*rim);
      coverage=clamp(.51+.32*breath+.32*rim+.34*gleam,0.,1.);
      float width=1.+min(12.,core*.65+2.)*breath;
      float film=1.-smoothstep(0.,1.,max(0.,edge)/width);
      float glint=1.-smoothstep(.1,1.,abs(edge-.66*width));
      light+=breathIntensity*((.14+.27*breath)*film+.26*breath*glint);
    } else if(breathIntensity>0.){
      float center=1.-smoothstep(0.,core,d);
      ink=mix(rgb,vec3(1.),breathIntensity*breath*(.22+.61*center));
      coverage=1.-breathIntensity*.34*(1.-breath);
    }
    float ring=0.;
    if(ringSpan>0.){
      for(int i=0;i<6;i++){
        if(float(i)>=ringCount)break;
        float t=fract(progress+offset+float(i)/ringCount);
        float front=t*(1.35-.35*t)*ringSpan;
        float wave=1.-smoothstep(.15,1.45,abs(edge-front));
        ring+=wave*.86*pow(1.-t,1.25);
      }
    }
    float exterior=max(0.,1.-fill-outline);
    float alpha=fill*coverage+outline+(light+ring)*exterior;
    if(alpha*energy*opacity<.001)discard;
    vec3 aura=glowTint.x<0.?rgb:glowTint;
    vec3 c=(ink*fill*coverage+border*outline+(aura*light+rgb*ring)*exterior)/max(.0001,alpha);
    gl_FragColor=vec4(c*max(1.,energy*alpha),min(1.,alpha*energy)*opacity);
    #include <colorspace_fragment>
  }
`;

// Globe.GL keys hover state by object. Within a GPU batch the hovered record can change
// without leaving the object, so refresh the existing label when its row changes.
export function globeBatch(object, layer) {
  let picked = null;
  return {
    object,
    layer,
    hovered: false,
    tooltip: null,
    get row() {
      return picked;
    },
    set row(row) {
      if (this.tooltip && picked !== row) this.tooltip.textContent = layer.describe(row);
      picked = row;
    },
  };
}

// Globe.GL picks custom objects. Narrow a batch pick to the nearest instance or visible dot.
export function pickBatch(object, rows, layer, radii) {
  const batch = globeBatch(object, layer);
  const cast = object.raycast.bind(object);
  object.raycast = (raycaster, hits) => {
    if (!layer.visible || !layer.style.pickable || layer.destroyed) return;
    const candidates = [];
    if (radii) {
      const { camera, ray } = raycaster;
      const projectedHeight = layer.globe.height() * camera.projectionMatrix.elements[5];
      const worldPerPixel = 2 / projectedHeight;
      const params = raycaster.params.Points;
      const prev = params.threshold;
      try {
        params.threshold =
          (camera.position.length() +
            object.geometry.boundingSphere.radius +
            object.geometry.boundingSphere.center.length()) *
          worldPerPixel *
          radii.max;
        cast(raycaster, candidates);
      } finally {
        params.threshold = prev;
      }
      const cosView = Math.abs(ray.direction.dot(camera.getWorldDirection(ray.direction.clone())));
      for (let i = candidates.length - 1; i >= 0; i--) {
        const hit = candidates[i];
        const depth = hit.distance * cosView;
        if (hit.distanceToRay > radii.sizes[hit.index] * worldPerPixel * depth) candidates.splice(i, 1);
      }
    } else cast(raycaster, candidates);
    if (!candidates.length) return;
    const nearest = candidates.reduce((a, b) => (a.distance <= b.distance ? a : b));
    batch.row = rows[nearest.instanceId ?? nearest.index ?? nearest.faceIndex];
    hits.push(nearest);
  };
  return batch;
}

export function pointCloud(layer, style, symbols, three) {
  if (!three) throw Error('Point rendering requires a Three.js namespace');
  const position = [],
    tint = [],
    sizes = [],
    strength = [],
    phase = [],
    pickSizes = [];
  let max = 0;
  symbols.forEach(({ row, radius, color, altitude, intensity = 1 }, i) => {
    const { x, y, z } = layer.globe.getCoords(row.lat, row.lng, altitude);
    position.push(x, y, z);
    const rgb = new three.Color(color);
    tint.push(rgb.r, rgb.g, rgb.b);
    sizes.push(radius);
    strength.push(intensity);
    phase.push((i * 0.61803398875) % 1);
    pickSizes.push(intensity > 0 ? Math.max(3, radius + (style.strokeWidth ?? 0)) : 0);
    max = Math.max(max, pickSizes.at(-1));
  });
  const halo = style.glow ? style.glowRadius : 0,
    span = style.pulse ? style.pulseRadius : 0;
  const geometry = new three.BufferGeometry();
  for (const [name, values, width] of [
    ['position', position, 3],
    ['tint', tint, 3],
    ['radius', sizes, 1],
    ['strength', strength, 1],
    ['phase', phase, 1],
  ]) {
    geometry.setAttribute(name, new three.Float32BufferAttribute(values, width));
  }
  geometry.computeBoundingSphere();
  const uniforms = {
    globeRadius: { value: layer.globe.getGlobeRadius() },
    progress: { value: 0 },
    pixelRatio: { value: 1 },
    padding: {
      value:
        Math.max(
          halo,
          span,
          style.strokeWidth ?? 0,
          layer.effect === 'bubble' ? Math.min(13, max * 0.65 + 3) : 0
        ) + 1.5,
    },
    breathIntensity: { value: style.breathIntensity ?? 0 },
    bubble: { value: layer.effect === 'bubble' },
    opacity: { value: style.opacity },
    stroke: { value: style.strokeWidth ?? 0 },
    border: { value: new three.Color(style.strokeColor ?? '#ffffff') },
    halo: { value: halo },
    power: { value: style.glowIntensity },
    decay: { value: style.falloff },
    glowTint: { value: style.glowColor ? new three.Color(style.glowColor) : new three.Vector3(-1, -1, -1) },
    ringSpan: { value: span },
    ringCount: { value: style.rings ?? 1 },
  };
  const material = new three.ShaderMaterial({
    uniforms,
    vertexShader: globePointVertex,
    fragmentShader: globePointFragment,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    blending: style.blend === 'additive' ? three.AdditiveBlending : three.NormalBlending,
  });
  const cloud = new three.Points(geometry, material);
  cloud.frustumCulled = false;
  cloud.renderOrder = 8;
  cloud.onBeforeRender = (renderer) => {
    uniforms.pixelRatio.value = renderer.getPixelRatio();
  };
  return pickBatch(
    cloud,
    symbols.map((s) => s.row),
    layer,
    { max, sizes: pickSizes }
  );
}
