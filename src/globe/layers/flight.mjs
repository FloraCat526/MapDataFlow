import { globeColor } from '../options.mjs';
import { pointCloud, globeBatch } from './symbols.mjs';

const globeRouteColors = {
  Asia: '#f8c96b',
  Europe: '#a898ff',
  Africa: '#62d9c1',
  Oceania: '#58c9f5',
  Americas: '#fa8caa',
  Other: '#b6c7d8',
};
const extraRouteColors = [
  '#6ee7b7',
  '#fda4af',
  '#93c5fd',
  '#c4b5fd',
  '#67e8f9',
  '#fdba74',
  '#a3e635',
  '#f9a8d4',
];

// Expand the two sides of each geodesic in screen space. Line width stays in CSS pixels
// as the camera zooms, while the individual samples still use the globe depth buffer.
const flightVertex = `
  attribute vec3 slope;
  attribute vec3 tint;
  attribute vec3 route;
  uniform float viewportHeight;
  uniform float trailWidth;
  uniform float halo;
  varying vec3 rgb;
  varying vec3 info;
  varying float along;
  varying float across;
  void main(){
    vec4 eye=modelViewMatrix*vec4(position,1.);
    vec3 dir=mat3(modelViewMatrix)*slope;
    vec2 tangent2d=dir.xy*(-eye.z)+eye.xy*dir.z;
    vec2 perpendicular=vec2(-tangent2d.y,tangent2d.x)/max(length(tangent2d),.00001);
    info=route;
    along=uv.x;
    rgb=tint;
    across=uv.y*(route.x*max(1.,trailWidth)*.5+halo+1.);
    eye.xy+=perpendicular*across*(-2.*eye.z)/(viewportHeight*projectionMatrix[1][1]);
    gl_Position=projectionMatrix*eye;
  }
`;
const flightFragment = `
  varying vec3 rgb;
  varying vec3 info;
  varying float along;
  varying float across;
  uniform float progress;
  uniform float opacity;
  uniform float track;
  uniform float span;
  uniform float halo;
  uniform float trailWidth;
  uniform vec3 light;
  uniform float focus;
  void main(){
    float distanceToAxis=abs(across);
    float radius=info.x*.5;
    float base=1.-smoothstep(-.65,.65,distanceToAxis-radius);
    float behind=fract(progress+info.y)-along;
    float tail=0.;
    if(span>0. && behind>=0. && behind<span) {
      float t=1.-behind/span;
      float edge=distanceToAxis-radius*mix(1.,trailWidth,t);
      float shaft=1.-smoothstep(-.6,.6,edge);
      float glow=halo>0.?pow(clamp(1.-max(0.,edge)/halo,0.,1.),2.):0.;
      tail=t*t*(shaft+.55*(1.-shaft)*glow);
    }
    float emphasis=focus<0.?1.:(abs(focus-info.z)<.5?1.8:.18);
    float alpha=max(base*track,tail)*opacity*emphasis;
    if(alpha<.002)discard;
    vec3 head=light.x<0.?mix(rgb,vec3(1.),.75):light;
    gl_FragColor=vec4(mix(rgb,head,tail),min(1.,alpha));
    #include <colorspace_fragment>
  }
`;

// Use an orthonormal great-circle basis, including a deterministic tangent for antipodal pairs.
function pathBasis(globe, row, three) {
  const normal = ([lng, lat]) => {
    const { x, y, z } = globe.getCoords(lat, lng, 0);
    return new three.Vector3(x, y, z).normalize();
  };
  const origin = normal(row.source),
    end = normal(row.target);
  const cosine = Math.max(-1, Math.min(1, origin.dot(end)));
  const tangent = end.addScaledVector(origin, -cosine);
  if (tangent.lengthSq() < 1e-20) {
    tangent.set(0, 1, 0);
    if (Math.abs(origin.y) > 0.9) tangent.set(1, 0, 0);
    tangent.addScaledVector(origin, -origin.dot(tangent));
  }
  return { origin, tangent: tangent.normalize(), angle: Math.acos(cosine) };
}

function routeMesh(layer, style, arcs, three) {
  const positions = [],
    slopes = [],
    uv = [],
    tints = [],
    info = [],
    indices = [],
    ranges = [];
  const radius = layer.globe.getGlobeRadius();
  const pos = new three.Vector3(),
    slope = new three.Vector3(),
    rgb = new three.Color();
  for (const [i, { row, width, colors }] of arcs.entries()) {
    const { origin, tangent, angle } = pathBasis(layer.globe, row, three);
    const rise = style.altitude ?? angle * style.arcScale;
    const steps = Math.max(12, Math.ceil(angle * 36));
    const first = positions.length / 6;
    ranges.push({ first, steps });
    const phase = (i * 0.61803398875 + 0.37) % 1;
    for (let j = 0; j <= steps; j++) {
      const t = j / steps,
        cos = Math.cos(t * angle),
        sin = Math.sin(t * angle);
      const scale = 1.001 + rise * Math.sin(t * Math.PI);
      pos.copy(origin).multiplyScalar(cos).addScaledVector(tangent, sin);
      slope
        .copy(tangent)
        .multiplyScalar(cos)
        .addScaledVector(origin, -sin)
        .multiplyScalar(scale * angle)
        .addScaledVector(pos, rise * Math.PI * Math.cos(t * Math.PI))
        .normalize();
      pos.multiplyScalar(radius * scale);
      rgb.set(globeColor(colors, t));
      for (const edge of [-1, 1]) {
        positions.push(pos.x, pos.y, pos.z);
        slopes.push(slope.x, slope.y, slope.z);
        uv.push(t, edge);
        tints.push(rgb.r, rgb.g, rgb.b);
        info.push(width, phase, i);
      }
      if (j === steps) continue;
      const k = (first + j) * 2;
      indices.push(k, k + 1, k + 2, k + 2, k + 1, k + 3);
    }
  }
  const geometry = new three.BufferGeometry();
  for (const [key, array, size] of [
    ['position', positions, 3],
    ['slope', slopes, 3],
    ['uv', uv, 2],
    ['tint', tints, 3],
    ['route', info, 3],
  ]) {
    geometry.setAttribute(key, new three.Float32BufferAttribute(array, size));
  }
  geometry.setIndex(indices);
  const uniforms = {
    progress: { value: 0 },
    opacity: { value: style.opacity },
    track: { value: style.trail ? style.lineOpacity : 1 },
    span: { value: style.trail ? style.trailLength : 0 },
    trailWidth: { value: style.trailWidth },
    halo: { value: style.trail ? style.trailGlow : 0 },
    light: { value: style.trailColor ? new three.Color(style.trailColor) : new three.Vector3(-1, -1, -1) },
    viewportHeight: { value: 1 },
    focus: { value: -1 },
  };
  const material = new three.ShaderMaterial({
    uniforms,
    vertexShader: flightVertex,
    fragmentShader: flightFragment,
    transparent: true,
    depthWrite: false,
    side: three.DoubleSide,
    forceSinglePass: true,
  });
  const mesh = new three.Mesh(geometry, material);
  mesh.renderOrder = 4;
  const batch = globeBatch(mesh, layer);
  let clock,
    index = -1;
  mesh.onBeforeRender = () => {
    uniforms.viewportHeight.value = layer.globe.height();
    uniforms.focus.value = batch.hovered ? index : -1;
    const now = performance.now();
    if (clock != null && style.trail && !layer.paused)
      uniforms.progress.value = (uniforms.progress.value + (now - clock) / style.duration) % 1;
    clock = now;
  };
  // Raycast the same centerlines the shader uses. The unexpanded triangle strip has zero area on the CPU.
  const a = new three.Vector3(),
    b = new three.Vector3(),
    crossing = new three.Vector3(),
    point = new three.Vector3();
  const path = geometry.getAttribute('position');
  mesh.raycast = (raycaster, hits) => {
    if (!layer.visible || !style.pickable || layer.destroyed) return;
    const { ray, camera } = raycaster;
    const pixel =
      (2 * Math.abs(ray.direction.dot(camera.getWorldDirection(a)))) /
      (layer.globe.height() * camera.projectionMatrix.elements[5]);
    let closest = Infinity,
      error = Infinity;
    index = -1;
    for (let i = 0; i < arcs.length; i++) {
      const { first, steps } = ranges[i];
      const threshold = Math.max(3, arcs[i].width / 2 + 1) * pixel;
      a.fromBufferAttribute(path, first * 2).applyMatrix4(mesh.matrixWorld);
      for (let j = 1; j <= steps; j++) {
        b.fromBufferAttribute(path, (first + j) * 2).applyMatrix4(mesh.matrixWorld);
        const distanceSq = ray.distanceSqToSegment(a, b, crossing);
        a.copy(b);
        const depth = crossing.distanceTo(ray.origin);
        const ratio = distanceSq / (depth * depth);
        if (
          depth < raycaster.near ||
          depth > raycaster.far ||
          ratio > threshold * threshold ||
          ratio >= error
        )
          continue;
        error = ratio;
        closest = depth;
        index = i;
        point.copy(crossing);
      }
    }
    if (index < 0) return;
    batch.row = arcs[index].row;
    hits.push({ object: mesh, distance: closest, point: point.clone(), index });
  };
  // Fit the actual route centerlines in the initial camera frame. Coordinates are in
  // globe radii. A point fits horizontally when distance - z >= abs(x) * scaleX.
  function fitDistance(eye, scaleX, scaleY) {
    const view = new three.Matrix4().lookAt(eye, new three.Vector3(), new three.Vector3(0, 1, 0)).transpose();
    const vertex = new three.Vector3();
    let distance = 0;
    // The two sides of the shader ribbon share each centerline position.
    for (let i = 0; i < path.count; i += 2) {
      vertex.fromBufferAttribute(path, i).applyMatrix4(view);
      const extent = Math.max(Math.abs(vertex.x) * scaleX, Math.abs(vertex.y) * scaleY);
      distance = Math.max(distance, vertex.z + extent);
    }
    return distance / radius;
  }
  return { batch, fitDistance };
}

export function drawFlights(layer, { style, rows, encode, three }) {
  if (!three) throw Error('Flight rendering requires a Three.js namespace');
  const categories = [...new Set(rows.map((row) => row.category))].sort();
  const categoryColors = new Map(
    categories.map((key, i) => [
      key,
      Object.hasOwn(globeRouteColors, key)
        ? globeRouteColors[key]
        : extraRouteColors[i % extraRouteColors.length],
    ])
  );
  const endpoints = new Map(),
    arcs = [];
  for (const [index, row] of rows.entries()) {
    const { width, color } = encode(row, index);
    const colors = layer.options.getColor ? [color] : (style.colors ?? [categoryColors.get(row.category)]);
    arcs.push({ row, width, colors });
    if (!style.endpoints) continue;
    for (const [pair, origin] of [
      [row.source, true],
      [row.target, false],
    ]) {
      const key = pair.join(',');
      if (endpoints.has(key) && (!origin || endpoints.get(key).row.origin)) continue;
      endpoints.set(key, {
        row: { ...row, lng: pair[0], lat: pair[1], origin },
        color: origin ? (style.originColor ?? colors[0]) : colors.at(-1),
        radius: origin ? (style.originRadius ?? style.endpointRadius) : style.endpointRadius,
        altitude: 0.002,
      });
    }
  }
  const { batch, fitDistance } = routeMesh(layer, style, arcs, three);
  const custom = [batch];
  if (endpoints.size) custom.push(pointCloud(layer, style, [...endpoints.values()], three));
  return { custom, categoryColors, fitDistance };
}
