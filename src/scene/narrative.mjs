import { waitForSceneMapFrame } from '../shared/map-frame.mjs';
import { normalizeScene, partialRoute, sampleScene, sceneIdPattern } from './plan.mjs';

const fc = (features) => ({ type: 'FeatureCollection', features });
const pointFeature = (location) => ({
  type: 'Feature',
  properties: { id: location.id, name: location.name },
  geometry: { type: 'Point', coordinates: location.coordinates },
});
const routeFeature = (route, progress = 1) => ({
  type: 'Feature',
  properties: { id: route.id, kind: route.kind },
  geometry: { type: 'LineString', coordinates: partialRoute(route.coordinates, progress) },
});

export class NarrativeViz {
  constructor(
    target,
    {
      data,
      provider = target.provider ?? 'maplibre',
      theme = 'dark',
      id = 'geo-scene',
      onChange = () => {},
    } = {}
  ) {
    if (!sceneIdPattern.test(id) || typeof onChange !== 'function')
      throw new Error('Scene requires a URL-safe id and onChange function');
    if (!['light', 'dark'].includes(theme)) throw new Error('Theme must be light or dark');
    this.target = target.__geoSceneTarget ? target : { provider, map: target };
    this.provider = provider;
    if (this.target.provider !== provider)
      throw new Error('Scene target provider must match selected provider');
    this.data = normalizeScene(data, { provider });
    this.id = id;
    this.theme = theme;
    this.onChange = onChange;
    this.time = 0;
    this.playing = false;
    this.destroyed = false;
    this.frame = null;
    this.queue = Promise.resolve();
    this.sources = [`${id}-locations`, `${id}-routes`, `${id}-progress`, `${id}-head`];
    this.layers = [
      `${id}-route-muted`,
      `${id}-route-glow`,
      `${id}-route`,
      `${id}-location-halo`,
      `${id}-location`,
      `${id}-selected`,
      `${id}-labels`,
      `${id}-head`,
      `${id}-route-schematic`,
    ];
    this.entities = [];
    this.rendered = { data: null, progressKey: null, headKey: null, selected: null, cameraKey: null };
    if (['maplibre', 'mapbox', 'maptiler'].includes(provider)) this.initializeMap();
    this.ready = this.seek(0);
  }
  initializeMap() {
    const map = this.target.map;
    if (!map?.isStyleLoaded()) throw new Error('Create NarrativeViz after map style load');
    if (this.sources.some((id) => map.getSource(id)) || this.layers.some((id) => map.getLayer(id)))
      throw new Error('Scene id already exists');
    this.sources.forEach((id, index) =>
      map.addSource(id, {
        type: 'geojson',
        data:
          index === 0
            ? fc(this.data.locations.map(pointFeature))
            : index === 1
              ? fc(this.data.routes.map((r) => routeFeature(r)))
              : fc([]),
      })
    );
    this.rendered.data = this.data;
    const accent = this.theme === 'dark' ? '#62d6fa' : '#277acb';
    map.addLayer({
      id: this.layers[0],
      type: 'line',
      source: this.sources[1],
      paint: { 'line-color': accent, 'line-opacity': 0.18, 'line-width': 2 },
      layout: { 'line-cap': 'round', 'line-join': 'round' },
    });
    map.addLayer({
      id: this.layers[1],
      type: 'line',
      source: this.sources[2],
      paint: { 'line-color': accent, 'line-opacity': 0.2, 'line-width': 10, 'line-blur': 5 },
      layout: { 'line-cap': 'round', 'line-join': 'round' },
    });
    map.addLayer({
      id: this.layers[2],
      type: 'line',
      source: this.sources[2],
      filter: ['==', ['get', 'kind'], 'provided'],
      paint: { 'line-color': accent, 'line-width': 3 },
      layout: { 'line-cap': 'round', 'line-join': 'round' },
    });
    map.addLayer({
      id: this.layers[8],
      type: 'line',
      source: this.sources[2],
      filter: ['==', ['get', 'kind'], 'schematic'],
      paint: { 'line-color': accent, 'line-width': 3, 'line-dasharray': [1.5, 1.5] },
      layout: { 'line-cap': 'round', 'line-join': 'round' },
    });
    map.addLayer({
      id: this.layers[3],
      type: 'circle',
      source: this.sources[0],
      paint: { 'circle-color': accent, 'circle-radius': 12, 'circle-opacity': 0.15 },
    });
    map.addLayer({
      id: this.layers[4],
      type: 'circle',
      source: this.sources[0],
      paint: {
        'circle-color': accent,
        'circle-radius': 4,
        'circle-stroke-color': this.theme === 'dark' ? '#122232' : '#fff',
        'circle-stroke-width': 1.5,
      },
    });
    map.addLayer({
      id: this.layers[5],
      type: 'circle',
      source: this.sources[0],
      filter: ['==', ['get', 'id'], ''],
      paint: {
        'circle-color': accent,
        'circle-radius': 8,
        'circle-stroke-color': '#fff',
        'circle-stroke-width': 2,
      },
    });
    map.addLayer({
      id: this.layers[6],
      type: 'symbol',
      source: this.sources[0],
      layout: {
        'text-field': ['get', 'name'],
        'text-font':
          this.provider === 'mapbox'
            ? ['Open Sans Regular', 'Arial Unicode MS Regular']
            : ['Noto Sans Regular'],
        'text-size': 11,
        'text-offset': [0, 1.4],
        'text-anchor': 'top',
      },
      paint: {
        'text-color': this.theme === 'dark' ? '#f3f8ff' : '#233f53',
        'text-halo-color': this.theme === 'dark' ? '#122232' : '#fff',
        'text-halo-width': 1.5,
      },
    });
    map.addLayer({
      id: this.layers[7],
      type: 'circle',
      source: this.sources[3],
      paint: {
        'circle-color': '#fff',
        'circle-radius': 4,
        'circle-stroke-color': accent,
        'circle-stroke-width': 2,
      },
    });
    this.removeHandler = () => this.destroy();
    map.on('remove', this.removeHandler);
  }
  seek(timeSeconds) {
    const data = this.data,
      state = sampleScene(data, timeSeconds);
    this.queue = this.queue
      .catch(() => {})
      .then(async () => {
        if (this.destroyed) throw new Error('Scene was destroyed');
        this.time = state.time;
        if (['maplibre', 'mapbox', 'maptiler'].includes(this.provider)) {
          const map = this.target.map;
          const release = this.target.frameGuard?.hold();
          try {
            await waitForSceneMapFrame(
              map,
              () => {
                const dataChanged = this.rendered.data !== data;
                if (dataChanged) {
                  map.getSource(this.sources[0]).setData(fc(data.locations.map(pointFeature)));
                  map.getSource(this.sources[1]).setData(fc(data.routes.map((r) => routeFeature(r))));
                  this.rendered.data = data;
                }
                const visible = state.routeStates.filter((s) => s.progress > 0),
                  progressKey = JSON.stringify(visible.map((s) => [s.route.id, s.progress]));
                if (dataChanged || this.rendered.progressKey !== progressKey) {
                  map
                    .getSource(this.sources[2])
                    .setData(fc(visible.map((s) => routeFeature(s.route, s.progress))));
                  this.rendered.progressKey = progressKey;
                }
                const head = state.route
                  ? partialRoute(state.route.coordinates, state.routeProgress).at(-1)
                  : null;
                const headKey = JSON.stringify(head);
                if (dataChanged || this.rendered.headKey !== headKey) {
                  map
                    .getSource(this.sources[3])
                    .setData(fc(head ? [pointFeature({ id: 'head', name: '', coordinates: head })] : []));
                  this.rendered.headKey = headKey;
                }
                const selected = state.location?.id ?? '';
                if (this.rendered.selected !== selected) {
                  map.setFilter(this.layers[5], ['==', ['get', 'id'], selected]);
                  this.rendered.selected = selected;
                }
                const cameraKey = JSON.stringify(state.camera);
                let sameCamera = this.rendered.cameraKey === cameraKey;
                // Respect a user's manual pan: a cached desired camera is only equal
                // if the SDK's current view also matches it.
                if (
                  sameCamera &&
                  ['getCenter', 'getZoom', 'getPitch', 'getBearing'].every(
                    (name) => typeof map[name] === 'function'
                  )
                ) {
                  const center = map.getCenter(),
                    close = (a, b) => Math.abs(a - b) < 1e-9,
                    angleClose = (a, b) => Math.abs(((((a - b) % 360) + 540) % 360) - 180) < 1e-9;
                  sameCamera =
                    angleClose(center.lng, state.camera.center[0]) &&
                    close(center.lat, state.camera.center[1]) &&
                    close(map.getZoom(), state.camera.zoom) &&
                    close(map.getPitch(), state.camera.pitch) &&
                    angleClose(map.getBearing(), state.camera.bearing);
                }
                if (!sameCamera) {
                  map.jumpTo(state.camera);
                  this.rendered.cameraKey = cameraKey;
                }
              },
              this.target.config?.timeout ?? 30000,
              { stage: `scene time ${state.time}`, sources: this.sources }
            );
            release?.(true);
          } catch (error) {
            release?.(false);
            throw error;
          }
        } else if (this.provider === 'static') this.renderStatic(state, data);
        else await this.renderCesium(state, data);
        this.onChange({ ...state, playing: this.playing });
        return state;
      });
    return this.queue;
  }
  renderStatic(state, data = this.data) {
    const { svg, stage, config } = this.target,
      [west, south, east, north] = config.geoBounds;
    const latitude =
      config.projection === 'equirectangular'
        ? (n) => n
        : (n) => Math.log(Math.tan(Math.PI / 4 + (n * Math.PI) / 360));
    const project = (p) => [
      ((p[0] - west) / (east - west)) * 1000,
      ((latitude(north) - latitude(p[1])) / (latitude(north) - latitude(south))) * 1000,
    ];
    const accent = this.theme === 'dark' ? '#62d6fa' : '#277acb';
    svg.replaceChildren();
    const make = (tag, attrs) => {
      const el = document.createElementNS(svg.namespaceURI, tag);
      Object.entries(attrs).forEach(([key, value]) => el.setAttribute(key, String(value)));
      svg.append(el);
      return el;
    };
    for (const entry of state.routeStates) {
      make('polyline', {
        points: entry.route.coordinates.map((p) => project(p).join(',')).join(' '),
        fill: 'none',
        stroke: accent,
        'stroke-width': 2,
        opacity: 0.2,
        'vector-effect': 'non-scaling-stroke',
      });
      if (entry.progress > 0)
        make('polyline', {
          points: partialRoute(entry.route.coordinates, entry.progress)
            .map((p) => project(p).join(','))
            .join(' '),
          fill: 'none',
          stroke: accent,
          'stroke-width': 3,
          'stroke-dasharray': entry.route.kind === 'schematic' ? '5 5' : 'none',
          'vector-effect': 'non-scaling-stroke',
        });
    }
    for (const place of data.locations) {
      const [x, y] = project(place.coordinates);
      make('circle', {
        cx: x,
        cy: y,
        r: place.id === state.location?.id ? 7 : 4,
        fill: accent,
        stroke: '#fff',
        'stroke-width': 1,
      });
      const label = make('text', {
        x,
        y: y + 18,
        fill: '#fff',
        'font-size': 12,
        'font-family': 'sans-serif',
        'text-anchor': 'middle',
        stroke: '#132438',
        'stroke-width': 2,
        'paint-order': 'stroke',
      });
      label.textContent = place.name;
    }
    if (state.route) {
      const [x, y] = project(partialRoute(state.route.coordinates, state.routeProgress).at(-1));
      make('circle', { cx: x, cy: y, r: 5, fill: '#fff', stroke: accent, 'stroke-width': 2 });
    }
    const [x, y] = project(state.camera.center),
      scale = 2 ** (state.camera.zoom - (config.baseZoom ?? data.chapters[0].camera.from.zoom));
    // Translation is a percentage of the original map frame, then scaled and rotated.
    stage.style.transform = `rotate(${-state.camera.bearing}deg) scale(${scale}) translate(${50 - x / 10}%,${50 - y / 10}%)`;
  }
  async renderCesium(state, data = this.data) {
    const { viewer, sdk: C } = this.target;
    this.entities.forEach((entity) => viewer.entities.remove(entity));
    this.entities = [];
    const color = C.Color.fromCssColorString(this.theme === 'dark' ? '#62d6fa' : '#277acb');
    for (const { route, progress } of state.routeStates) {
      this.entities.push(
        viewer.entities.add({
          polyline: {
            positions: C.Cartesian3.fromDegreesArray(route.coordinates.flat()),
            width: 2,
            material: color.withAlpha(0.18),
            clampToGround: true,
          },
        })
      );
      if (progress > 0)
        this.entities.push(
          viewer.entities.add({
            polyline: {
              positions: C.Cartesian3.fromDegreesArray(partialRoute(route.coordinates, progress).flat()),
              width: 3,
              material: route.kind === 'schematic' ? new C.PolylineDashMaterialProperty({ color }) : color,
              clampToGround: true,
            },
          })
        );
    }
    for (const place of data.locations)
      this.entities.push(
        viewer.entities.add({
          position: C.Cartesian3.fromDegrees(...place.coordinates),
          point: {
            pixelSize: place.id === state.location?.id ? 10 : 6,
            color,
            outlineColor: C.Color.WHITE,
            outlineWidth: 1,
            heightReference: C.HeightReference.CLAMP_TO_GROUND,
          },
          label: {
            text: place.name,
            font: '12px sans-serif',
            fillColor: C.Color.WHITE,
            outlineColor: C.Color.BLACK,
            outlineWidth: 2,
            style: C.LabelStyle.FILL_AND_OUTLINE,
            pixelOffset: new C.Cartesian2(0, 18),
            heightReference: C.HeightReference.CLAMP_TO_GROUND,
          },
        })
      );
    if (state.route)
      this.entities.push(
        viewer.entities.add({
          position: C.Cartesian3.fromDegrees(
            ...partialRoute(state.route.coordinates, state.routeProgress).at(-1)
          ),
          point: {
            pixelSize: 7,
            color: C.Color.WHITE,
            outlineColor: color,
            outlineWidth: 2,
            heightReference: C.HeightReference.CLAMP_TO_GROUND,
          },
        })
      );
    viewer.camera.setView({
      destination: C.Cartesian3.fromDegrees(...state.camera.center, state.camera.height),
      orientation: {
        heading: C.Math.toRadians(state.camera.bearing),
        pitch: C.Math.toRadians(state.camera.pitch - 90),
        roll: 0,
      },
    });
    await new Promise((resolve, reject) => {
      const started = Date.now();
      let timer, remove;
      const check = () => {
        if (this.destroyed) {
          clearTimeout(timer);
          remove?.();
          reject(new Error('Scene was destroyed'));
          return;
        }
        if (viewer.scene.globe.tilesLoaded && this.target.tilesets.every((t) => t.tilesLoaded)) {
          clearTimeout(timer);
          remove?.();
          resolve();
          return;
        }
        if (Date.now() - started > (this.target.config.timeout ?? 30000)) {
          clearTimeout(timer);
          remove?.();
          reject(new Error('Cesium frame timed out while loading terrain or imagery'));
          return;
        }
        clearTimeout(timer);
        timer = setTimeout(() => viewer.scene.requestRender(), 25);
      };
      remove = viewer.scene.postRender.addEventListener(check);
      viewer.scene.requestRender();
    });
  }
  play() {
    if (this.destroyed) throw new Error('Scene was destroyed');
    if (this.playing) return;
    if (this.time >= this.data.duration) this.time = 0;
    this.playing = true;
    let previous = null;
    const step = async (timestamp) => {
      if (!this.playing || this.destroyed) return;
      const next = this.time + (previous == null ? 0 : Math.min(0.25, (timestamp - previous) / 1000));
      previous = timestamp;
      try {
        await this.seek(next);
      } catch (error) {
        this.pause();
        this.onChange({ error });
        return;
      }
      if (!this.playing || this.destroyed) return;
      if (this.time >= this.data.duration) {
        this.pause();
        this.onChange({ ...sampleScene(this.data, this.time), playing: false });
        return;
      }
      this.frame = requestAnimationFrame(step);
    };
    this.frame = requestAnimationFrame(step);
  }
  pause() {
    this.playing = false;
    if (this.frame != null) cancelAnimationFrame(this.frame);
    this.frame = null;
  }
  setData(data) {
    const next = normalizeScene(data, { provider: this.provider });
    this.pause();
    this.data = next;
    return this.seek(0);
  }
  setTheme(theme) {
    if (!['dark', 'light'].includes(theme)) throw new Error('Theme must be dark or light');
    this.theme = theme;
    if (['maplibre', 'mapbox', 'maptiler'].includes(this.provider)) {
      const map = this.target.map,
        accent = theme === 'dark' ? '#62d6fa' : '#277acb';
      for (const layer of [...this.layers.slice(0, 3), this.layers[8]])
        map.setPaintProperty(layer, 'line-color', accent);
      for (const layer of this.layers.slice(3, 6)) map.setPaintProperty(layer, 'circle-color', accent);
      map.setPaintProperty(this.layers[6], 'text-color', theme === 'dark' ? '#f3f8ff' : '#233f53');
      map.setPaintProperty(this.layers[6], 'text-halo-color', theme === 'dark' ? '#122232' : '#fff');
      map.setPaintProperty(this.layers[7], 'circle-stroke-color', accent);
    }
    return this.seek(this.time);
  }
  inspect() {
    return {
      provider: this.provider,
      rendererOwner: this.provider === 'static' ? 'svg-over-uploaded-image' : 'provider-native',
      chapters: this.data.chapters.length,
      locations: this.data.locations.length,
      routes: this.data.routes.length,
      duration: this.data.duration,
      time: this.time,
      playing: this.playing,
      frameAddressable: true,
      basemap: this.target.basemapController?.inspect?.() ?? null,
    };
  }
  destroy() {
    if (this.destroyed) return;
    this.pause();
    this.destroyed = true;
    if (['maplibre', 'mapbox', 'maptiler'].includes(this.provider)) {
      const map = this.target.map;
      map.off('remove', this.removeHandler);
      for (const layer of [...this.layers].reverse()) if (map.getLayer(layer)) map.removeLayer(layer);
      for (const source of this.sources) if (map.getSource(source)) map.removeSource(source);
    } else if (this.provider === 'cesium')
      this.entities.forEach((e) => this.target.viewer.entities.remove(e));
    else this.target.svg.replaceChildren();
    this.entities = [];
  }
}
