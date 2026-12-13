import globePlaces from './places.json' with { type: 'json' };
import { acceptsGlobeOption, globeLabelRules } from './options.mjs';

const placeNames = {};
for (const kind of ['cities', 'countries']) {
  placeNames[kind] = new Set(globePlaces[kind].flatMap(([zh, en]) => [zh, en]));
}
const labelDefaults = {
  mode: 'none',
  language: 'zh',
  cities: [],
  countries: [],
  highlight: '',
  highlightColor: '#ffda86',
};

export function labelOptions(input, previous = labelDefaults) {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw Error('Expected a globe labels object');
  for (const [key, value] of Object.entries(input)) {
    const rule = Object.hasOwn(globeLabelRules, key) && globeLabelRules[key];
    const valid =
      rule === 'place'
        ? value === '' || placeNames.cities.has(value) || placeNames.countries.has(value)
        : rule === 'cities' || rule === 'countries'
          ? Array.isArray(value) && value.every((name) => placeNames[rule].has(name))
          : rule && acceptsGlobeOption(rule, value);
    if (!valid) throw Error('Invalid globe labels.' + key);
  }
  return {
    ...previous,
    ...input,
    cities: [...(input.cities ?? previous.cities)],
    countries: [...(input.countries ?? previous.countries)],
  };
}

// Interleave the two lists so a crowded view cannot spend its entire label budget on one type.
export function globeLabelPlaces(options) {
  const places = [];
  for (const kind of ['cities', 'countries']) {
    if (options.mode !== kind && options.mode !== 'both') continue;
    const allowed = new Set(options[kind]);
    globePlaces[kind].forEach(([zh, en, lng, lat], rank) => {
      if (allowed.size && !allowed.has(zh) && !allowed.has(en)) return;
      const highlighted = zh === options.highlight || en === options.highlight;
      places.push({
        name: options.language === 'zh' ? zh : en,
        lng,
        lat,
        city: kind === 'cities',
        explicit: allowed.size > 0,
        highlighted,
        rank,
      });
    });
  }
  return places.sort(
    (a, b) =>
      Number(b.highlighted) - Number(a.highlighted) ||
      Number(b.explicit) - Number(a.explicit) ||
      a.rank - b.rank
  );
}

export function listGlobePlaces(language = 'zh') {
  if (!globeLabelRules.language.includes(language)) throw Error('Invalid globe labels.language');
  const name = ([zh, en]) => (language === 'zh' ? zh : en);
  return { cities: globePlaces.cities.map(name), countries: globePlaces.countries.map(name) };
}

const glyphSize = 24;
function placeFont(place) {
  const size = glyphSize * (place.highlighted ? 1.2 : place.city ? 1 : 1.07);
  return `${place.highlighted ? 600 : place.city ? 400 : 550} ${size}px "PingFang SC","Microsoft YaHei",system-ui,sans-serif`;
}

function paintPlace(ctx, place, options, light) {
  const { width, height, anchor, highlighted, city, name } = place;
  const accent = options.highlightColor;
  const textColor = options.color ?? (light ? '#153649' : '#f4faf9');
  const halo = light ? '#f6fbff' : '#091a25';
  const cx = width / 2,
    cy = height - (highlighted ? 32 : 24);
  if (city) {
    if (highlighted) {
      const glow = ctx.createRadialGradient(cx, anchor, 1, cx, anchor, 31);
      glow.addColorStop(0, accent + 'ea');
      glow.addColorStop(0.38, accent + '85');
      glow.addColorStop(1, accent + '00');
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, width, height);
      ctx.strokeStyle = accent;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(cx, anchor, 19, 0, 2 * Math.PI);
      ctx.stroke();
    }
    ctx.shadowColor = halo;
    ctx.shadowBlur = highlighted ? 0 : 8;
    ctx.strokeStyle = highlighted ? '#fff6d6' : textColor;
    ctx.fillStyle = highlighted ? accent : light ? '#f3f8fbb0' : '#152b38a0';
    ctx.lineWidth = highlighted ? 2.8 : 2.2;
    ctx.beginPath();
    ctx.arc(cx, anchor, highlighted ? 9 : 6, 0, 2 * Math.PI);
    ctx.fill();
    ctx.stroke();
  }
  if (highlighted) {
    ctx.shadowColor = '#081c26a0';
    ctx.shadowBlur = 12;
    ctx.fillStyle = '#102732f5';
    ctx.beginPath();
    ctx.roundRect(6, cy - 24, width - 12, 49, 15);
    ctx.fill();
  }
  ctx.font = placeFont(place);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = halo;
  ctx.shadowBlur = highlighted ? 0 : 6;
  ctx.lineJoin = 'round';
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = halo + (light ? 'd0' : '65');
  ctx.fillStyle = highlighted ? accent : textColor;
  if (!highlighted) ctx.strokeText(name, cx, cy);
  ctx.fillText(name, cx, cy);
}

// Rasterize once per choice of labels. Rotation only moves the visible quads.
function placeTexture(places, options, light, three, renderer) {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  const width = 1024;
  let x = 0,
    y = 0,
    line = 0;
  for (const place of places) {
    ctx.font = placeFont(place);
    place.width = Math.ceil(ctx.measureText(place.name).width) + (place.highlighted ? 46 : 24);
    place.pinHeight = place.city ? (place.highlighted ? 50 : 22) : 0;
    place.height = (place.highlighted ? 64 : 48) + place.pinHeight;
    place.anchor = place.city ? (place.highlighted ? 30 : 14) : place.height / 2;
    if (x + place.width > width) {
      x = 0;
      y += line;
      line = 0;
    }
    place.x = x;
    place.y = y;
    line = Math.max(line, place.height);
    x += place.width;
  }
  const ratio = Math.min(
    Math.max(1.25, renderer.getPixelRatio()),
    2,
    renderer.capabilities.maxTextureSize / Math.max(width, y + line)
  );
  canvas.width = Math.ceil(width * ratio);
  canvas.height = Math.ceil((y + line) * ratio);
  for (const place of places) {
    ctx.save();
    ctx.setTransform(ratio, 0, 0, ratio, ratio * place.x, ratio * place.y);
    ctx.beginPath();
    ctx.rect(0, 0, place.width, place.height);
    ctx.clip();
    paintPlace(ctx, place, options, light);
    ctx.restore();
    place.u = (ratio * place.x) / canvas.width;
    place.v = 1 - (ratio * place.y) / canvas.height;
    place.u2 = (ratio * (place.x + place.width)) / canvas.width;
    place.split = 1 - (ratio * (place.y + place.pinHeight)) / canvas.height;
    place.v2 = 1 - (ratio * (place.y + place.height)) / canvas.height;
  }
  const texture = new three.CanvasTexture(canvas);
  texture.colorSpace = three.SRGBColorSpace;
  return texture;
}

// Perspective horizon: a surface point P faces camera C exactly when P·C > R².
// Work in globe-local coordinates, including the initial spin and scale of Globe.GL.
export function layoutGlobeLabels(places, options, { eye, radius, transform, width, height, focalLength }) {
  const distance = eye.length() / radius;
  if (distance <= 1) return [];
  const screenRadius = focalLength / Math.sqrt(distance * distance - 1);
  const size =
    options.fontSize ??
    Math.max(11, Math.min(24, Math.round(Math.min(width, height, screenRadius * 2.2) * 0.02)));
  const scale = size / glyphSize;
  const limit = options.maxCount ?? Math.min(40, Math.max(4, Math.round(screenRadius / 25)));
  const projected = eye.clone().set(0, 0, 0).applyMatrix4(transform);
  const cx = (width * (1 + projected.x)) / 2,
    cy = (height * (1 - projected.y)) / 2;
  const boxes = [];
  for (const place of places) {
    const facing = (place.position.dot(eye) / (radius * radius) - 1) / (distance - 1);
    if (facing <= 0.035) continue;
    projected.copy(place.position).applyMatrix4(transform);
    const x = (width * (1 + projected.x)) / 2;
    const y = (height * (1 - projected.y)) / 2;
    const l = x - (place.width * scale) / 2,
      r = x + (place.width * scale) / 2;
    // At the lower limb, keep the pin fixed and put its caption above the city.
    const marker = y - place.anchor * scale;
    const below = marker + place.height * scale;
    const above =
      place.city &&
      (below > height || (y > cy && Math.hypot(x - cx, below - cy - size * 0.5) > screenRadius));
    const t = above ? marker - (place.height - place.pinHeight) * scale : marker;
    const b = t + place.height * scale;
    if (l < 0 || t < 0 || r > width || b > height) continue;
    const overlaps = boxes.some((box) => {
      // A country name has no pin. It can sit a little closer to a city without losing the distinction.
      const gap = (place.explicit ? 0.1 : place.city === box.place.city ? 1.15 : 0.32) * size;
      return l < box.r + gap && r > box.l - gap && t < box.b + gap && b > box.t - gap;
    });
    if (overlaps) continue;
    const fade = Math.min(1, (facing - 0.035) / 0.14);
    boxes.push({ place, l, r, t, b, marker, above, alpha: fade * fade * (3 - 2 * fade) });
    if (boxes.length >= limit) break;
  }
  return boxes;
}

function placeBatch(three, map, count) {
  const geometry = new three.BufferGeometry();
  const position = new three.BufferAttribute(new Float32Array(count * 12), 3).setUsage(
    three.DynamicDrawUsage
  );
  const uv = new three.BufferAttribute(new Float32Array(count * 8), 2).setUsage(three.DynamicDrawUsage);
  geometry.setAttribute('position', position);
  geometry.setAttribute('uv', uv);
  const index = [];
  for (let i = 0; i < count * 4; i += 4) index.push(i, i + 1, i + 2, i, i + 2, i + 3);
  geometry.setIndex(index);
  geometry.setDrawRange(0, 0);
  const material = new three.ShaderMaterial({
    transparent: true,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    uniforms: { atlas: { value: map } },
    vertexShader: `
      varying vec2 glyphUV;
      varying float opacity;
      void main() {
        glyphUV = uv;
        opacity = position.z;
        gl_Position = vec4(position.xy,0.,1.);
      }
    `,
    fragmentShader: `
      uniform sampler2D atlas;
      varying vec2 glyphUV;
      varying float opacity;
      void main() {
        gl_FragColor = texture2D(atlas,glyphUV);
        gl_FragColor.a *= opacity;
        #include <colorspace_fragment>
      }
    `,
  });
  const mesh = new three.Mesh(geometry, material);
  mesh.name = 'MapDataFlow place names';
  mesh.renderOrder = 1000;
  mesh.frustumCulled = false;
  mesh.raycast = () => {};
  function upload(boxes, width, height) {
    let quads = 0;
    for (const { place, l, r, t, b, marker, above, alpha } of boxes) {
      const left = (2 * l) / width - 1,
        right = (2 * r) / width - 1;
      function draw(y1, y2, v1, v2) {
        const top = 1 - (2 * y1) / height,
          bottom = 1 - (2 * y2) / height;
        const n = 4 * quads++;
        position.setXYZ(n, left, top, alpha);
        position.setXYZ(n + 1, left, bottom, alpha);
        position.setXYZ(n + 2, right, bottom, alpha);
        position.setXYZ(n + 3, right, top, alpha);
        uv.setXY(n, place.u, v1);
        uv.setXY(n + 1, place.u, v2);
        uv.setXY(n + 2, place.u2, v2);
        uv.setXY(n + 3, place.u2, v1);
      }
      if (above) {
        draw(t, marker, place.split, place.v2);
        draw(marker, b, place.v, place.split);
      } else draw(t, b, place.v, place.v2);
    }
    geometry.setDrawRange(0, quads * 6);
    position.needsUpdate = uv.needsUpdate = true;
  }
  return { mesh, upload };
}

export function createGlobeLabels(globe, three, options, light) {
  const places = globeLabelPlaces(options);
  if (!places.length) return null;
  const scene = globe.scene();
  const radius = globe.getGlobeRadius();
  for (const place of places)
    place.position = new three.Vector3().copy(globe.getCoords(place.lat, place.lng));
  const map = placeTexture(places, options, light, three, globe.renderer());
  const { mesh, upload } = placeBatch(three, map, 2 * Math.min(places.length, options.maxCount ?? 40));
  const transform = new three.Matrix4(),
    last = new three.Matrix4(),
    inverse = new three.Matrix4();
  const eye = new three.Vector3();
  let lastWidth, lastHeight, surface;
  scene.add(mesh);
  return {
    render() {
      surface ??= scene.getObjectByProperty('material', globe.globeMaterial())?.parent;
      if (!surface || !surface.visible || surface.matrixWorld.getMaxScaleOnAxis() < 0.98) {
        mesh.visible = false;
        return;
      }
      mesh.visible = true;
      const camera = globe.camera(),
        width = globe.width(),
        height = globe.height();
      transform
        .multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
        .multiply(surface.matrixWorld);
      if (lastWidth === width && lastHeight === height && last.equals(transform)) return;
      lastWidth = width;
      lastHeight = height;
      last.copy(transform);
      inverse.copy(surface.matrixWorld).invert();
      eye.setFromMatrixPosition(camera.matrixWorld).applyMatrix4(inverse);
      upload(
        layoutGlobeLabels(places, options, {
          eye,
          radius,
          transform,
          width,
          height,
          focalLength: (height * camera.projectionMatrix.elements[5]) / 2,
        }),
        width,
        height
      );
    },
    destroy() {
      mesh.removeFromParent();
      mesh.geometry.dispose();
      mesh.material.dispose();
      map.dispose();
    },
  };
}
