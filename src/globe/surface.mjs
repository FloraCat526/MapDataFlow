import landMask from './land.json' with { type: 'json' };
import { checkGlobeStyle, GLOBE_STYLES } from './options.mjs';

export const GLOBE_TEXTURE =
  'https://cdn.jsdelivr.net/npm/three-globe@2.45.2/example/img/earth-blue-marble.jpg';
const globeRelief = 'https://cdn.jsdelivr.net/npm/three-globe@2.45.2/example/img/earth-topology.png';

const surfacePresets = {
  dots: {
    backgroundColor: '#0d1725',
    landColor: '#8ca7c4',
    oceanColor: '#192c44',
    dotRadius: 0.18,
    dotSpacing: 1.55,
    dotOpacity: 0.75,
    atmosphereColor: '#81b6e8',
    atmosphereAltitude: 0.05,
    rimIntensity: 0.16,
    rimPower: 14,
  },
  'atlas-dark': {
    backgroundColor: '#080f1c',
    landColor: '#1d4666',
    oceanColor: '#07182b',
    atmosphereColor: '#4198ed',
    bumpScale: 4.5,
    rimIntensity: 0.85,
  },
  'atlas-light': {
    backgroundColor: '#fcf9f4',
    landColor: '#fffaf2',
    oceanColor: '#a9d3ea',
    atmosphereColor: '#cce9ff',
    atmosphereAltitude: 0.035,
    ambientLight: 1.65,
    bumpScale: 3.2,
    rimIntensity: 0.5,
    rimPower: 3,
  },
  'atlas-stars': {
    backgroundColor: '#0b1b23',
    landColor: '#8ba1a2',
    oceanColor: '#24404c',
    atmosphereColor: '#82c6e4',
    atmosphereAltitude: 0.195,
    rimColor: '#94dbea',
    rimIntensity: 0.44,
    rimPower: 7,
    ambientLight: 1.3,
    directionalLight: 1.7,
    bumpScale: 4.9,
    stars: true,
    graticules: true,
  },
  'satellite-dark': { backgroundColor: '#040917', atmosphereColor: '#4067b1' },
  'satellite-day': { backgroundColor: '#040917', atmosphereColor: '#4987df' },
};

// Draw the land mask once per style change. Background dots never enter a data or picking channel.
function globeAtlas(style, options) {
  const width = landMask.width,
    height = width / 2,
    canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: style === 'dots' });
  const path = new Path2D(landMask.rings.join(''));
  ctx.fillStyle = options.landColor;
  for (const offset of [-width, 0, width]) {
    ctx.setTransform(1, 0, 0, 1, offset, 0);
    ctx.fill(path, 'evenodd');
  }
  ctx.resetTransform();
  if (style === 'dots') {
    const mask = ctx.getImageData(0, 0, width, height).data;
    ctx.clearRect(0, 0, width, height);
    ctx.globalAlpha = options.dotOpacity;
    const step = (width * options.dotSpacing) / 360,
      r = (width * options.dotRadius) / 360;
    // Compensate for meridian convergence to keep physical dot spacing even near the poles.
    for (let y = step / 2, line = 0; y < height; y += step, line++) {
      const latitudeScale = Math.sin((y * Math.PI) / height);
      const cells = Math.max(1, Math.round((width * latitudeScale) / step));
      const spacing = width / cells;
      ctx.beginPath();
      for (let i = 0; i < cells; i++) {
        const x = (i + (line % 2 ? 0.25 : 0.75)) * spacing;
        if (mask[4 * (Math.floor(y) * width + Math.floor(x)) + 3] < 128) continue;
        ctx.moveTo(x + r / latitudeScale, y);
        ctx.ellipse(x, y, r / latitudeScale, r, 0, 0, 2 * Math.PI);
      }
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
  ctx.globalCompositeOperation = 'destination-over';
  ctx.fillStyle = options.oceanColor;
  ctx.fillRect(0, 0, width, height);
  if (style === 'atlas-stars' && options.graticules) {
    // Keep the meridians continuous through the polar caps and soften the grid at the limb.
    ctx.globalCompositeOperation = 'source-over';
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#d5edf117';
    ctx.beginPath();
    for (let i = 0; i <= 36; i++) {
      const d = (i * width) / 36;
      ctx.moveTo(d, 0);
      ctx.lineTo(d, height);
      if (i < 18) {
        ctx.moveTo(0, d);
        ctx.lineTo(width, d);
      }
    }
    ctx.stroke();
  }
  return canvas;
}

// Fixed seed keeps the sky still across captures, resizing and style switches.
function starBackdrop(globe, three, color) {
  const scene = globe.scene();
  const previous = scene.background;
  const canvas = document.createElement('canvas');
  const size = 1536;
  canvas.width = canvas.height = size;
  const context = canvas.getContext('2d');
  context.fillStyle = color;
  context.fillRect(0, 0, size, size);
  let seed = 1588;
  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  for (let i = 0; i < 6500; i++) {
    const x = random() * size,
      y = random() * size,
      intensity = random() ** 4;
    const radius = 0.42 + intensity * 0.83;
    context.globalAlpha = 0.1 + intensity * 0.31;
    context.fillStyle = i % 6 ? '#a0ccdd' : '#ffeccc';
    context.beginPath();
    context.arc(x, y, radius, 0, Math.PI * 2);
    context.fill();
    if (intensity > 0.77) {
      context.globalAlpha = 0.05;
      context.beginPath();
      context.arc(x, y, radius * 2.6, 0, Math.PI * 2);
      context.fill();
    }
  }
  const map = new three.CanvasTexture(canvas);
  map.colorSpace = three.SRGBColorSpace;
  map.wrapS = map.wrapT = three.RepeatWrapping;
  const resize = () => map.repeat.set(globe.width() / size, globe.height() / size);
  resize();
  const observer = new ResizeObserver(resize);
  observer.observe(globe.renderer().domElement);
  scene.background = map;
  return () => {
    observer.disconnect();
    if (scene.background === map) scene.background = previous;
    map.dispose();
  };
}

export function surfaceOptions(style, options = {}) {
  if (!GLOBE_STYLES.includes(style)) throw Error('Unknown globe style: ' + style);
  const values = checkGlobeStyle('surface', options);
  if (style !== 'dots' && Object.keys(values).some((k) => k.startsWith('dot')))
    throw Error('Dot options require dots style');
  if (style.startsWith('satellite') && (values.landColor || values.oceanColor))
    throw Error('Satellite imagery uses its own land and ocean colors');
  return {
    atmosphere: true,
    atmosphereAltitude: 0.085,
    rimIntensity: 0.35,
    rimPower: 7,
    ambientLight: 1.35,
    directionalLight: 1.5,
    bumpScale: 0,
    graticules: false,
    stars: false,
    ...surfacePresets[style],
    ...values,
  };
}

// Keep one material. A slow image from a previous style must never replace the newly selected one.
export function createSurface(globe, three) {
  let removeSky;
  let revision = 0,
    current;
  const material = globe.globeMaterial();
  // Add a view-dependent inner rim to Globe.GL's lit surface, without another sphere or draw call.
  const highlands = { value: 0 };
  const rim = { tint: { value: new three.Color() }, intensity: { value: 0 }, power: { value: 1 } };
  // Globe.GL clears its initially empty bumpImageUrl asynchronously. A warm texture
  // cache can win that race. Keep ownership of the selected map across the first frame.
  let relief;
  const originalRender = material.onBeforeRender;
  material.onBeforeRender = function (...args) {
    originalRender.apply(this, args);
    if (relief && !this.bumpMap) {
      this.bumpMap = relief;
      this.needsUpdate = true;
    }
  };
  const originalCompile = material.onBeforeCompile;
  material.onBeforeCompile = function (shader, renderer) {
    originalCompile.call(this, shader, renderer);
    Object.assign(shader.uniforms, {
      rimTint: rim.tint,
      rimStrength: rim.intensity,
      rimPower: rim.power,
      highlands,
    });
    shader.fragmentShader =
      'uniform vec3 rimTint; uniform float rimStrength, rimPower, highlands;\n' +
      shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        `
        float rimAngle=1.-clamp(dot(normalize(vNormal),normalize(vViewPosition)),0.,1.);
        #ifdef USE_BUMPMAP
          if (highlands > 0.) {
            float altitude = texture2D(bumpMap, vBumpMapUv).r;
            outgoingLight *= 1. + highlands * altitude * vec3(1.27,1.1,1.);
            outgoingLight *= (1. - .32*rimAngle);
          }
        #endif
        outgoingLight+=rimTint*rimStrength*pow(rimAngle,rimPower);
        #include <opaque_fragment>
      `
      );
  };
  function disposeMaps() {
    material.map?.dispose();
    relief?.dispose();
    relief = null;
    material.map = material.bumpMap = null;
  }
  function set(style, options = {}, texture) {
    const s = surfaceOptions(style, options);
    const satellite = style.startsWith('satellite');
    if (texture != null && (!satellite || typeof texture !== 'string' || !/^https?:\/\//.test(texture)))
      throw Error('Custom imagery needs a satellite style and HTTP(S) texture URL');
    const ticket = ++revision;
    current = style;
    removeSky?.();
    removeSky = s.stars ? starBackdrop(globe, three, s.backgroundColor) : null;
    globe
      .backgroundColor(s.backgroundColor)
      .showAtmosphere(s.atmosphere)
      .atmosphereColor(s.atmosphereColor)
      .atmosphereAltitude(s.atmosphereAltitude)
      .showGraticules(s.graticules && style !== 'atlas-stars');
    for (const light of globe.lights()) {
      if (light.isAmbientLight) light.intensity = s.ambientLight;
      else if (light.isDirectionalLight) light.intensity = s.directionalLight;
    }
    disposeMaps();
    rim.tint.value.set(s.rimColor ?? s.atmosphereColor);
    highlands.value = style === 'atlas-stars' ? 1 : 0;
    rim.power.value = s.rimPower;
    rim.intensity.value = s.rimIntensity;
    material.shininess = 4;
    material.specular.set('#132940');
    material.color.set(style === 'satellite-dark' ? '#354963' : '#ffffff');
    material.bumpScale = s.bumpScale;
    material.needsUpdate = true;
    const tasks = [];
    function load(url, slot) {
      tasks.push(
        new three.TextureLoader().loadAsync(url).then(
          (tex) => {
            if (ticket !== revision) {
              tex.dispose();
              return;
            }
            if (slot === 'map') tex.colorSpace = three.SRGBColorSpace;
            else relief = tex;
            material[slot] = tex;
            material.needsUpdate = true;
          },
          (err) => {
            if (ticket === revision) throw Error('Unable to load globe texture ' + url, { cause: err });
          }
        )
      );
    }
    if (satellite) load(texture ?? GLOBE_TEXTURE, 'map');
    else {
      material.map = new three.CanvasTexture(globeAtlas(style, s));
      material.map.colorSpace = three.SRGBColorSpace;
      material.map.anisotropy = 4;
    }
    if (s.bumpScale > 0) load(globeRelief, 'bumpMap');
    return Promise.all(tasks).then(() => ticket === revision);
  }
  return {
    set,
    get style() {
      return current;
    },
    destroy() {
      revision++;
      material.onBeforeRender = originalRender;
      material.onBeforeCompile = originalCompile;
      removeSky?.();
      disposeMaps();
    },
  };
}
