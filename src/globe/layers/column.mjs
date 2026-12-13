import { pickBatch, pointCloud } from './symbols.mjs';
import { canRise } from '../motion.mjs';

function columnBatch(layer, style, columns, three) {
  if (!three) throw Error('Columns require a Three.js namespace');
  // Anchor at the foot, then scale along the local Y axis before rotating to the surface normal.
  const shape = new three.CylinderGeometry(1, 1, 1, style.sides);
  shape.translate(0, 0.5, 0);
  const options = { transparent: style.opacity < 1, opacity: style.opacity };
  const material = new three.MeshPhongMaterial({ ...options, shininess: 16 });
  const mesh = new three.InstancedMesh(shape, material, columns.length);
  const up = new three.Vector3(0, 1, 0),
    normal = new three.Vector3(),
    frame = new three.Object3D();
  const globeRadius = layer.globe.getGlobeRadius();
  columns.forEach(({ row, radius, height, color }, i) => {
    const c = layer.globe.getCoords(row.lat, row.lng, style.altitude);
    frame.position.set(c.x, c.y, c.z);
    frame.quaternion.setFromUnitVectors(up, normal.copy(frame.position).normalize());
    const width = globeRadius * Math.sin((radius * Math.PI) / 180);
    frame.scale.set(width, height * globeRadius, width);
    frame.updateMatrix();
    mesh.setMatrixAt(i, frame.matrix);
    mesh.setColorAt(i, new three.Color(color));
  });
  mesh.instanceMatrix.needsUpdate = true;
  mesh.instanceColor.needsUpdate = true;
  return pickBatch(
    mesh,
    columns.map((c) => c.row),
    layer
  );
}

// Every instance shares this small, foot-anchored cylinder. Animate its local Y axis
// rather than regenerating per-row transforms. The final bounds enclose every frame.
function columnRise(custom, columns, globeRadius, three) {
  const { geometry } = custom[0].object;
  geometry.computeBoundingSphere();
  const vertices = geometry.getAttribute('position').setUsage(three.DynamicDrawUsage);
  const top = [];
  for (let i = 0; i < vertices.count; i++) if (vertices.getY(i) > 0) top.push(i);
  const tips = custom[1]?.object.geometry;
  const points = tips?.getAttribute('position').setUsage(three.DynamicDrawUsage);
  const start = points?.clone(),
    end = points?.clone();
  if (tips) {
    const v = new three.Vector3();
    for (let i = 0; i < columns.length; i++) {
      v.fromBufferAttribute(end, i);
      v.setLength(v.length() - columns[i].height * globeRadius);
      start.setXYZ(i, v.x, v.y, v.z);
      tips.boundingSphere.expandByPoint(v);
    }
  }
  return (amount) => {
    for (const i of top) vertices.setY(i, amount);
    vertices.needsUpdate = true;
    if (points) {
      for (let i = 0; i < points.array.length; i++) {
        points.array[i] = start.array[i] + amount * (end.array[i] - start.array[i]);
      }
      points.needsUpdate = true;
    }
  };
}

export function drawColumns(layer, { rows, style, encode, three }) {
  const columns = rows.map((row, i) => ({ row, ...encode(row, i) }));
  const packet = { custom: [columnBatch(layer, style, columns, three)] };
  if (style.glow || style.tipRadius > 0) {
    const tips = columns.map((c) => ({
      row: c.row,
      color: c.color,
      radius: style.tipRadius || 1.25,
      altitude: c.height + (style.altitude ?? 0) + 0.0005,
    }));
    packet.custom.push(pointCloud(layer, style, tips, three));
  }
  if (canRise(layer, style))
    packet.rise = columnRise(packet.custom, columns, layer.globe.getGlobeRadius(), three);
  return packet;
}
