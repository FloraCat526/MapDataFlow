import { pointFeatures, metricScale, unscaleMetric } from './effect-core.mjs';

const circumference = 2 * Math.PI * 6371008.8;
const mercator = (p) => [
  (p[0] + 180) / 360,
  0.5 - Math.asinh(Math.tan((p[1] * Math.PI) / 180)) / (2 * Math.PI),
];
export const surfaceColors = ['#275fca', '#13c8e5', '#60e6bd', '#ffdb78', '#fa7862', '#ffecda'];

// Keep the domain, bandwidth and normalization fixed across filters. Binning with
// bilinear splats and separable Gaussian blur avoids a points × pixels loop.
export function surfaceDomain(data, { weight, valueField, radiusMeters, resolution = 120 }) {
  const input = pointFeatures(data, 'HeatSurfaceLayer');
  let west = Infinity,
    east = -Infinity,
    north = Infinity,
    south = -Infinity,
    valid = 0;
  const samples = input.map((row) => {
    const [x, y] = mercator(row.geometry.coordinates);
    west = Math.min(west, x);
    east = Math.max(east, x);
    north = Math.min(north, y);
    south = Math.max(south, y);
    const v = weight === 'count' ? 1 : valueField ? row.properties[valueField] : row.properties.__viz?.value;
    if (v != null && (!Number.isFinite(v) || v < 0))
      throw Error('Heat values must be finite and nonnegative');
    if (v != null) valid++;
    return [x, y, v ?? 0];
  });
  if (!input.length) throw Error('The surface requires point data');
  if (!valid) throw Error('No valid surface weights');
  const origin = [(west + east) / 2, (north + south) / 2];
  const metres = circumference / Math.cosh(2 * Math.PI * (0.5 - origin[1]));
  const span = Math.max(east - west, south - north) * metres;
  if (span > 1000000 || east - west > 0.5)
    throw Error('Choose a regional extent for a continuous heat surface');
  const radius = radiusMeters ?? Math.max(100, span / 11);
  const step = (span + 2 * radius) / (resolution - 1);
  if (radius < 3 * step) throw Error('Increase surface radius or resolution for this extent');
  return { samples, origin, metres, radius, step, n: resolution };
}

function densityAtNodes({ samples, n, origin, step, metres, radius }, indices) {
  const data = new Float64Array(n * n),
    scratch = new Float64Array(n * n);
  const scale = metres / step,
    offset = (n - 1) * 0.5;
  for (const i of indices) {
    const [mx, my, weight] = samples[i];
    const x = (mx - origin[0]) * scale + offset,
      y = (my - origin[1]) * scale + offset;
    const a = Math.floor(x),
      b = Math.floor(y),
      u = x - a,
      v = y - b,
      base = b * n + a;
    data[base] += (1 - u) * (1 - v) * weight;
    data[base + 1] += u * (1 - v) * weight;
    data[base + n] += (1 - u) * v * weight;
    data[base + n + 1] += u * v * weight;
  }
  const half = Math.floor(radius / step);
  const kernel = Float64Array.from({ length: 2 * half + 1 }, (_, i) =>
    Math.exp(-4.5 * (((i - half) * step) / radius) ** 2)
  );
  function blur(src, dst) {
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) {
        let sum = 0;
        for (let j = Math.max(0, x - half); j <= Math.min(n - 1, x + half); j++)
          sum += src[y * n + j] * kernel[half + j - x];
        dst[x * n + y] = sum;
      }
  }
  blur(data, scratch);
  blur(scratch, data);
  return data;
}

export function surfaceMesh(
  domain,
  indices,
  { maxHeight, colors = surfaceColors, scale = 'linear' },
  fullPeak
) {
  const values = densityAtNodes(domain, indices);
  const { n, step, radius, metres } = domain;
  const peak = fullPeak ?? values.reduce((a, b) => Math.max(a, b), 0);
  if (!Number.isFinite(peak)) throw Error('Surface density overflow');
  const height = maxHeight ?? radius * 1.35;
  const ramp = colors.map((c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) / 255));
  const vertices = new Float32Array(n * n * 9),
    triangles = [];
  const level = (i) => (peak > 0 ? metricScale(Math.min(1, values[i] / peak), scale) : 0);
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const k = j * n + i,
        z = level(k),
        t = z * (ramp.length - 1),
        lo = Math.min(ramp.length - 2, Math.floor(t));
      const color = ramp[lo].map((c, a) => c + (t - lo) * (ramp[lo + 1][a] - c));
      const slopeX = ((level(i ? n * j + i - 1 : k) - level(i < n - 1 ? k + 1 : k)) * height) / (step * 2);
      const slopeY = ((level(j ? k - n : k) - level(j < n - 1 ? k + n : k)) * height) / (step * 2);
      vertices.set(
        [
          ((i - (n - 1) / 2) * step) / metres,
          ((j - (n - 1) / 2) * step) / metres,
          (z * height) / metres,
          ...color,
          slopeX,
          slopeY,
          z,
        ],
        k * 9
      );
      if (i < n - 1 && j < n - 1 && Math.max(z, level(k + 1), level(k + n), level(k + n + 1)) > 0.002)
        triangles.push(k, k + n, k + 1, k + 1, k + n, k + n + 1);
    }
  return { vertices, indices: new Uint32Array(triangles), peak, height, scale, origin: domain.origin };
}

// Project the same animated triangles that WebGL draws. Pick the frontmost
// interpolated surface value, never the nearest input event on the ground.
export function pickSurface(mesh, matrix, progress, x, y) {
  const { vertices, indices } = mesh;
  const xy = new Float64Array((vertices.length / 9) * 4);
  for (let i = 0; i < vertices.length / 9; i++) {
    const u = vertices[i * 9],
      v = vertices[i * 9 + 1],
      z = vertices[i * 9 + 2] * progress;
    const calc = (r) => matrix[r] * u + matrix[4 + r] * v + matrix[8 + r] * z + matrix[12 + r];
    const w = calc(3);
    xy.set([calc(0) / w, calc(1) / w, calc(2) / w, 1 / w], i * 4);
  }
  let closest = Infinity,
    result = null;
  for (let k = 0; k < indices.length; k += 3) {
    const a = 4 * indices[k],
      b = 4 * indices[k + 1],
      c = 4 * indices[k + 2];
    const dx = xy[a] - xy[c],
      dy = xy[a + 1] - xy[c + 1],
      ex = xy[b] - xy[c],
      ey = xy[b + 1] - xy[c + 1];
    const det = dx * ey - ex * dy;
    if (Math.abs(det) < 1e-16 || xy[a + 3] <= 0 || xy[b + 3] <= 0 || xy[c + 3] <= 0) continue;
    const u = ((x - xy[c]) * ey - (y - xy[c + 1]) * ex) / det;
    const v = ((y - xy[c + 1]) * dx - (x - xy[c]) * dy) / det,
      w = 1 - u - v;
    if (Math.min(u, v, w) < 0) continue;
    const depth = u * xy[a + 2] + v * xy[b + 2] + w * xy[c + 2];
    if (depth >= closest) continue;
    const p = u * xy[a + 3],
      q = v * xy[b + 3],
      r = w * xy[c + 3];
    const level =
      (p * vertices[indices[k] * 9 + 8] +
        q * vertices[indices[k + 1] * 9 + 8] +
        r * vertices[indices[k + 2] * 9 + 8]) /
      (p + q + r);
    if (level > 0.002) {
      closest = depth;
      result = { relativeIntensity: unscaleMetric(level, mesh.scale), height: level * mesh.height };
    }
  }
  return result;
}
