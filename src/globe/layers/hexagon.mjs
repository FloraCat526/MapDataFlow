import { canRise, addFlatTarget } from '../motion.mjs';
import { pickBatch } from './symbols.mjs';

export function globeBins(samples, style, h3) {
  if (!h3) throw Error('Hexagon columns require h3-js');
  const groups = new Map();
  for (const { lat, lng, value } of samples) {
    const id = h3.latLngToCell(lat, lng, style.resolution);
    let bin = groups.get(id);
    if (!bin) {
      bin = { id, count: 0, total: 0, min: Infinity, max: -Infinity };
      groups.set(id, bin);
    }
    bin.count++;
    bin.total += value;
    bin.min = Math.min(bin.min, value);
    bin.max = Math.max(bin.max, value);
  }
  return Array.from(groups.values(), (bin) => {
    const [lat, lng] = h3.cellToLatLng(bin.id);
    const value = {
      count: bin.count,
      sum: bin.total,
      mean: bin.total / bin.count,
      min: bin.min,
      max: bin.max,
    }[style.aggregation];
    if (!Number.isFinite(value)) throw Error('Invalid H3 aggregate');
    return { id: bin.id, lat, lng, value, count: bin.count, label: 'H3 ' + bin.id };
  });
}

// Tessellate directly on the sphere. Longitude winding is ambiguous around a pole or the date line.
// A single indexed pick table covers pentagons, hexagons and cells split by icosahedron edges.
export function drawHexagons(layer, { rows, style, three, encode }) {
  if (!three) throw Error('Hexagon rendering requires a Three.js namespace');
  const { h3 } = layer.runtime;
  const positions = [],
    colors = [],
    edges = [],
    picks = [];
  const normal = (lat, lng) => {
    const p = layer.globe.getCoords(lat, lng, 0);
    return new three.Vector3(p.x, p.y, p.z).normalize();
  };
  const radius = layer.globe.getGlobeRadius();
  const push = (a, b, c, color, row) => {
    for (const v of [a, b, c]) {
      positions.push(v.x, v.y, v.z);
      colors.push(color.r, color.g, color.b);
    }
    picks.push(row);
  };
  const depth = Math.max(0, 3 - style.resolution);
  function cap(a, b, c, tint, row, level, r) {
    if (!level) {
      push(a, b, c, tint, row);
      return;
    }
    const ab = a.clone().add(b).setLength(r),
      bc = b.clone().add(c).setLength(r),
      ca = c.clone().add(a).setLength(r);
    cap(a, ab, ca, tint, row, level - 1, r);
    cap(ab, b, bc, tint, row, level - 1, r);
    cap(ca, bc, c, tint, row, level - 1, r);
    cap(ab, bc, ca, tint, row, level - 1, r);
  }
  for (const [i, row] of rows.entries()) {
    const { color, height } = encode(row, i);
    const topRadius = radius * (1 + Math.max(0.0006, height));
    const center = normal(row.lat, row.lng);
    const peak = center.clone().multiplyScalar(topRadius);
    const ring = h3
      .cellToBoundary(row.id)
      .map(([lat, lng]) => normal(lat, lng).lerp(center, style.gap).normalize());
    const top = new three.Color(color);
    const side = style.sideColor ? new three.Color(style.sideColor) : top.clone().multiplyScalar(0.72);
    for (let j = 0; j < ring.length; j++) {
      const a = ring[j],
        b = ring[(j + 1) % ring.length];
      const aTop = a.clone().multiplyScalar(topRadius),
        bTop = b.clone().multiplyScalar(topRadius);
      cap(peak, aTop, bTop, top, row, depth, topRadius);
      // Subdivide the rim as well, so coarse cells do not open a gap between cap and wall.
      const count = 2 ** depth;
      let start = aTop;
      for (let k = 1; k <= count; k++) {
        const end = a
          .clone()
          .lerp(b, k / count)
          .setLength(topRadius);
        if (style.strokeColor) edges.push(...start.toArray(), ...end.toArray());
        const footA = start.clone().setLength(radius),
          footB = end.clone().setLength(radius);
        push(footA, footB, end, side, row);
        push(footA, end, start, side, row);
        start = end;
      }
    }
  }
  const geometry = new three.BufferGeometry();
  geometry.setAttribute('position', new three.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new three.Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  const rising = canRise(layer, style);
  if (rising) addFlatTarget(geometry, radius, three);
  const mesh = new three.Mesh(
    geometry,
    new three.MeshPhongMaterial({
      vertexColors: true,
      opacity: style.opacity,
      transparent: style.opacity < 1,
      shininess: 8,
      emissive: '#080e18',
      side: three.DoubleSide,
    })
  );
  if (edges.length) {
    const lines = new three.BufferGeometry();
    lines.setAttribute('position', new three.Float32BufferAttribute(edges, 3));
    if (rising) addFlatTarget(lines, radius, three);
    const outline = new three.LineSegments(
      lines,
      new three.LineBasicMaterial({ color: style.strokeColor, transparent: true, opacity: style.opacity })
    );
    if (rising) outline.morphTargetInfluences = mesh.morphTargetInfluences;
    outline.raycast = () => {};
    mesh.add(outline);
  }
  const rise = rising
    ? (amount) => {
        mesh.morphTargetInfluences[0] = 1 - amount;
      }
    : null;
  return { custom: [pickBatch(mesh, picks, layer)], rise };
}
