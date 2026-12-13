import { globeBatch } from './symbols.mjs';
import { canRise, addFlatTarget } from '../motion.mjs';
import { clampUnit, globeColor } from '../options.mjs';

// Truncate each Gaussian at three bandwidths. Iterate only intersecting latitude bands and
// wrap longitudes before accumulating, so the date line and the poles are not texture edges.
export function globeDensity(rows, bandwidth) {
  const radians = Math.PI / 180,
    sigma = bandwidth * radians,
    cut = 3 * sigma,
    limit = Math.cos(cut);
  // Keep the same sample grid when switching from color to relief. Even counts include the equator.
  const height = 2 * Math.max(60, Math.min(360, Math.ceil(540 / bandwidth)));
  const width = 2 * height;
  const values = new Float64Array(height * width + width);
  const step = Math.PI / height;
  let maximum = 0;
  for (const { lat, lng, value } of rows) {
    if (!Number.isFinite(value) || value < 0) throw Error('Heat weights must be nonnegative');
    if (value === 0) continue;
    const latitude = lat * radians,
      x0 = ((lng + 180) * radians) / step;
    const top = Math.max(0, Math.floor((Math.PI / 2 - latitude - cut) / step));
    const bottom = Math.min(height, Math.ceil((Math.PI / 2 - latitude + cut) / step));
    for (let y = top; y <= bottom; y++) {
      const phi = Math.PI / 2 - y * step;
      const a = Math.sin(latitude) * Math.sin(phi);
      const b = Math.cos(latitude) * Math.cos(phi);
      const span = b < 1e-12 ? width / 2 : Math.acos(Math.max(-1, Math.min(1, (limit - a) / b))) / step;
      const start = Math.ceil(x0 - span);
      const end = Math.min(start + width - 1, Math.floor(x0 + span));
      for (let x = start; x <= end; x++) {
        const dot = a + b * Math.cos((x - x0) * step);
        if (dot < limit) continue;
        const angle = Math.acos(Math.min(1, dot)) / sigma;
        const cell = y * width + ((x + width) % width);
        // Taper the outer half-band so log scales never reveal a circular cutoff.
        const fade = clampUnit((3 - angle) * 2);
        values[cell] += Math.exp(-0.5 * angle * angle) * (fade * fade * (3 - 2 * fade)) * value;
        maximum = Math.max(maximum, values[cell]);
      }
    }
  }
  if (!Number.isFinite(maximum)) throw Error('Heat weights overflow');
  return { values, width, height, maximum };
}

// Keep just the cells touched by the heat field. Both poles and the date line share vertices
// so normal smoothing, color interpolation and picking continue across the seam.
function heatTopology({ values, width, height }) {
  const south = height * width;
  const ids = new Uint32Array(values.length);
  let count = 0,
    size = 0;
  function visit(emit) {
    for (let y = 0; y < height; y++) {
      const row = y * width;
      for (let x = 0; x < width; x++) {
        const left = row + x,
          right = row + ((x + 1) % width);
        const a = y === 0 ? 0 : left,
          b = y === 0 ? 0 : right;
        const c = y === height - 1 ? south : left + width,
          d = y === height - 1 ? south : right + width;
        if (values[a] || values[b] || values[c] || values[d]) emit(a, b, c, d);
      }
    }
  }
  visit((a, b, c, d) => {
    ids[a] ||= ++count;
    ids[b] ||= ++count;
    ids[c] ||= ++count;
    ids[d] ||= ++count;
    size += a === b || c === d ? 3 : 6;
  });
  const indices = count > 65535 ? new Uint32Array(size) : new Uint16Array(size);
  let index = 0;
  function triangle(a, b, c) {
    indices[index++] = ids[a] - 1;
    indices[index++] = ids[b] - 1;
    indices[index++] = ids[c] - 1;
  }
  visit((a, b, c, d) => {
    if (a !== b) triangle(a, c, b);
    if (c !== d) triangle(b, c, d);
  });
  return { ids, indices, count };
}

function heatLevel(t, scale) {
  if (scale === 'log') return Math.log1p(99 * t) / Math.log1p(99);
  return scale === 'sqrt' ? Math.sqrt(t) : t;
}

// Shape the merged field independently of the color scale. The threshold keeps low
// densities on the surface, while sharpness narrows the slopes without moving the maximum.
function heatElevation(effect, style) {
  if (effect === 'heatmap') return () => 0;
  const { height, threshold, sharpness, heightScale } = style;
  const floor = heatLevel(threshold, heightScale);
  return (density) => {
    const q = clampUnit((heatLevel(density, heightScale) - floor) / (1 - floor));
    return height * (1 - Math.pow(1 - q, 1 / sharpness));
  };
}

function heatGeometry(field, radius, style, effect, three) {
  const { width, height, values, maximum } = field;
  const { ids, indices, count } = heatTopology(field);
  const positions = new Float32Array(count * 3),
    colors = new Float32Array(count * 4);
  const samples = style.pickable ? new Float32Array(count * 2) : null;
  const elevation = heatElevation(effect, style);
  const ramp = Array.from({ length: 256 }, (_, i) => new three.Color(globeColor(style.colors, i / 255)));
  const raised = effect === 'heat-surface';
  // The elevation transfer is independent of the palette and its exposure. Cold shoulders
  // stay colored at the surface and neighboring observations share the same foot.
  for (let cell = 0; cell < ids.length; cell++) {
    const i = ids[cell] - 1;
    if (i < 0) continue;
    const density = values[cell] / maximum;
    const level = heatLevel(density, style.scale);
    const t = clampUnit(level * style.intensity),
      tint = ramp[Math.round(t * 255)];
    const r = radius * (1 + style.altitude + elevation(density));
    const lng = ((cell % width) * Math.PI) / height - Math.PI;
    const lat = Math.PI / 2 - (Math.floor(cell / width) * Math.PI) / height;
    const radial = r * Math.cos(lat);
    positions[3 * i] = radial * Math.sin(lng);
    positions[3 * i + 1] = r * Math.sin(lat);
    positions[3 * i + 2] = radial * Math.cos(lng);
    colors[4 * i] = tint.r;
    colors[4 * i + 1] = tint.g;
    colors[4 * i + 2] = tint.b;
    const fade = clampUnit(level / 0.48);
    const alpha = raised ? fade * fade * (3 - 2 * fade) : Math.min(1, t * 3.5);
    colors[4 * i + 3] = alpha;
    if (samples) {
      samples[2 * i] = density;
      samples[2 * i + 1] = alpha;
    }
  }
  const geometry = new three.BufferGeometry();
  geometry.setIndex(new three.BufferAttribute(indices, 1));
  geometry.setAttribute('position', new three.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new three.BufferAttribute(colors, 4));
  if (samples) geometry.setAttribute('uv', new three.BufferAttribute(samples, 2));
  if (effect !== 'heatmap') geometry.computeVertexNormals();
  return geometry;
}

export function drawHeat(layer, { rows, style, three }) {
  if (!three) throw Error('Heat rendering requires a Three.js namespace');
  const field = globeDensity(rows, style.bandwidth);
  const radius = layer.globe.getGlobeRadius();
  const geometry = heatGeometry(field, radius, style, layer.effect, three);
  const rising = field.maximum > 0 && canRise(layer, style);
  if (rising) addFlatTarget(geometry, radius * (1 + style.altitude), three, true);
  const raised = layer.effect !== 'heatmap';
  // A raised field can fold across the line of sight. Depth-test its peaks against one
  // another, while a flat translucent field must leave the other surface layers visible.
  const materialOptions = {
    vertexColors: true,
    transparent: true,
    opacity: style.opacity,
    depthWrite: raised,
    alphaTest: 0.001,
    toneMapped: false,
  };
  const material = raised
    ? new three.MeshPhongMaterial({ ...materialOptions, shininess: 8, specular: '#142339' })
    : new three.MeshBasicMaterial(materialOptions);
  // A soft view-space light keeps the slopes legible as the globe turns.
  if (raised) {
    material.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        `
          float rim=pow(1.-clamp(dot(normal,normalize(vViewPosition)),0.,1.),3.);
          float light=dot(normal,normalize(vec3(-.65,.8,.44)));
          vec3 tint=diffuseColor.rgb*(.85+.44*light+rim*.08)+vec3(.09,.078,.068)*smoothstep(.76,1.,light);
          outgoingLight=mix(outgoingLight,tint,.89);
          #include <opaque_fragment>
        `
      );
    };
  }
  const mesh = new three.Mesh(geometry, material);
  mesh.renderOrder = 1;
  const batch = globeBatch(mesh, layer);
  const intersect = mesh.raycast.bind(mesh);
  mesh.raycast = (ray, hits) => {
    if (!style.pickable || !layer.visible || layer.destroyed) return;
    const candidates = [];
    intersect(ray, candidates);
    for (const hit of candidates.sort((a, b) => a.distance - b.distance)) {
      // Three interpolates the two scalar channels at the actual triangle hit.
      if (hit.uv.y * style.opacity < material.alphaTest) continue;
      const point = mesh.worldToLocal(hit.point.clone());
      const lat = (Math.atan2(point.y, Math.hypot(point.x, point.z)) * 180) / Math.PI;
      const lng = (Math.atan2(point.x, point.z) * 180) / Math.PI;
      batch.row = { label: '相对热度', lat, lng, value: clampUnit(hit.uv.x) };
      hits.push(hit);
      break;
    }
  };
  const rise = rising
    ? (amount) => {
        mesh.morphTargetInfluences[0] = 1 - amount;
      }
    : null;
  return { custom: [batch], rise };
}
