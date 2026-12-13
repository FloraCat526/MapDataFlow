import { optionsFor, MapComponent } from './component.mjs';
import { mountGlLayer } from './layers/gl.mjs';

// Bind the optional renderer once. A regular GL page has no deck.gl dependency.
export function createGlComponents(mountAdditivePoints) {
  class GLViz extends MapComponent {
    constructor(map, options = {}) {
      super();
      const effect = new.target.effect,
        { data, provider, id, theme, onPick, onError, spec, effectOptions } = optionsFor(effect, options);
      if (!['maplibre', 'mapbox'].includes(provider))
        throw Error(`${effect} needs a verified implementation for ${provider}`);
      if (Object.keys(effectOptions).length) throw Error(`${effect} options must be placed in spec`);
      const layerSpec = { ...spec, effect, theme };
      const mount = layerSpec.blendMode === 'additive' ? mountAdditivePoints : mountGlLayer;
      if (!mount) throw Error('This page does not include the additive renderer');
      this.layer = mount(map, data, layerSpec, {
        provider,
        prefix: id,
        defaultPrefix: `geo-${effect}`,
        onError,
        onPick: (result) => {
          if (result.loadLeaves) onPick({ effect, kind: 'cluster', items: [], ...result });
          else onPick({ effect, kind: 'features', ...result });
        },
      });
      this.ready = this.layer.ready;
    }
    setSelected(ids) {
      return this.layer.setSelected(ids);
    }
  }

  class PointsViz extends GLViz {
    static effect = 'points';
  }
  class BubbleViz extends GLViz {
    static effect = 'bubble';
  }
  class ClusterViz extends GLViz {
    static effect = 'cluster';
  }
  class HeatmapViz extends GLViz {
    static effect = 'heatmap';
  }
  class LineViz extends GLViz {
    static effect = 'line';
  }
  class FillViz extends GLViz {
    static effect = 'fill';
  }
  class ExtrusionViz extends GLViz {
    static effect = 'extrusion';
  }

  return Object.freeze({
    points: PointsViz,
    bubble: BubbleViz,
    cluster: ClusterViz,
    heatmap: HeatmapViz,
    line: LineViz,
    fill: FillViz,
    extrusion: ExtrusionViz,
  });
}
