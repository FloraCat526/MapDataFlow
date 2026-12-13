import { bindGlobeMotion } from './motion.mjs';

// Globe.GL setters replace a whole channel. Merge visible contributions by layer ID before writing.
const globeRuntimes = new WeakMap();
const globeChannels = ['polygons', 'custom'];
const renderChannels = {
  polygons: 'polygonsData',
  custom: 'customLayerData',
};

function globeLabel(d) {
  if (!d?.row) return '';
  const el = document.createElement('span');
  if (d.object) d.tooltip = el;
  el.textContent = d.layer.describe(d.row);
  return el;
}
function globePick(d, event) {
  if (d?.row) d.layer.pick(d.row, event);
}
function attachChannel(globe, channel) {
  switch (channel) {
    case 'polygons':
      globe
        .polygonGeoJsonGeometry((d) => d.row.geometry)
        .polygonAltitude((d) => d.height)
        .polygonStrokeColor((d) => d.stroke)
        .polygonCapColor((d) => d.color)
        .polygonSideColor((d) => d.side)
        .polygonLabel(globeLabel)
        .onPolygonClick(globePick)
        .polygonsTransitionDuration(0)
        .onPolygonHover((d) => globe.polygonStrokeColor((row) => (d === row ? '#ecf7ff' : row.stroke)));
      break;
    case 'custom':
      globe
        .customThreeObject((d) => d.object)
        .customThreeObjectUpdate(() => {})
        .customLayerLabel(globeLabel)
        .onCustomLayerClick(globePick)
        .onCustomLayerHover((item, previous) => {
          if (previous) {
            previous.hovered = false;
            previous.tooltip = null;
          }
          if (item) item.hovered = true;
        });
      break;
  }
}

export function globeRuntime(globe) {
  let runtime = globeRuntimes.get(globe);
  if (!runtime) {
    const layers = new Map(),
      bound = new Set();
    runtime = {
      layers,
      three: globalThis.THREE,
      h3: globalThis.h3,
      autoRotate: true,
      paused: false,
      disposed: false,
      refresh(layer, old) {
        if (runtime.disposed) return;
        for (const channel of globeChannels) {
          if (!old?.[channel]?.length && !layer.packet?.[channel]?.length) continue;
          if (!bound.has(channel)) {
            attachChannel(globe, channel);
            bound.add(channel);
          }
          const combined = [];
          for (const item of layers.values()) {
            if (item.visible && item.packet[channel])
              for (const datum of item.packet[channel]) combined.push(datum);
          }
          globe[renderChannels[channel]](combined);
        }
        runtime.motion();
      },
      motion() {
        if (runtime.disposed) return;
        const active = [...layers.values()].filter((layer) => layer.visible && !layer.paused);
        if (runtime.labels || active.some(({ packet }) => packet.rise || packet.cycle)) {
          runtime.unbindMotion ??= bindGlobeMotion(globe, runtime);
        } else if (runtime.unbindMotion) {
          runtime.unbindMotion();
          runtime.unbindMotion = null;
        }
        globe.controls().autoRotate =
          runtime.autoRotate &&
          !runtime.paused &&
          (!layers.size ? runtime.hosted === true : active.length > 0);
      },
    };
    globeRuntimes.set(globe, runtime);
    globe.pointerEventsFilter((_, d) => d?.layer?.style?.pickable !== false);
  }
  return runtime;
}

export function disposeSymbols(packet) {
  for (const { object } of packet?.custom ?? []) {
    object.traverse((node) => {
      node.geometry?.dispose();
      node.material?.dispose();
      node.dispose?.();
    });
  }
}
