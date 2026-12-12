import { checkGlobeProvider } from './data.mjs';

export const GLOBE_VERSION = '2.46.2';
export const GLOBE_TEXTURE = 'https://cdn.jsdelivr.net/npm/three-globe@2.45.2/example/img/earth-night.jpg';

export function createGlobe(
  host,
  {
    provider,
    GlobeCtor = globalThis.Globe,
    texture = GLOBE_TEXTURE,
    center = { lat: 16, lng: 12, altitude: 2.1 },
    motion = true,
  } = {}
) {
  checkGlobeProvider(provider);
  if (!host || typeof GlobeCtor !== 'function') throw Error('Globe.GL is unavailable');
  const globe = new GlobeCtor(host, {
    animateIn: motion,
    waitForGlobeReady: true,
    rendererConfig: { alpha: true, antialias: true },
  });
  globe
    .backgroundColor('rgba(0,0,0,0)')
    .globeImageUrl(texture)
    .showAtmosphere(true)
    .atmosphereColor('#599dc5')
    .atmosphereAltitude(0.105);
  // A restrained specular edge preserves the night texture and the data colors.
  const material = globe.globeMaterial();
  material.shininess = 6;
  material.specular?.set('#17374c');
  for (const light of globe.lights()) {
    if (light.isAmbientLight) light.intensity *= 1.1;
    else if (light.isDirectionalLight) light.intensity *= 0.9;
  }
  // Bound the drawing buffer on high-density screens without reducing data.
  globe.renderer().setPixelRatio(Math.min(globalThis.devicePixelRatio || 1, 1.75));
  globe.pointOfView(center, 0);
  globe.controls().autoRotate = motion;
  globe.controls().autoRotateSpeed = 0.16;
  globe.controls().enableDamping = true;
  globe.controls().dampingFactor = 0.08;
  return globe;
}
