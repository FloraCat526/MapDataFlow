import { projectMapData } from '../providers/coordinates.mjs';
import { mountNativeLayer } from './layers/native.mjs';

// Public lifecycle for an already initialized vendor map. Never mutate source coordinates.
export function createProviderViz(
  map,
  {
    provider,
    SDK,
    region,
    data,
    effect,
    spec = {},
    theme = 'dark',
    id,
    onPick = () => {},
    onError = () => {},
  },
  initialProjection
) {
  if (!map || !SDK) throw new Error('Pass an initialized provider map and its SDK');
  if (
    !spec ||
    typeof spec !== 'object' ||
    Array.isArray(spec) ||
    Object.hasOwn(spec, 'provider') ||
    (spec.effect && spec.effect !== effect)
  ) {
    throw new Error('Pass provider at the top level and use a matching effect');
  }
  if (effect === 'category-points' && spec.colorBy && spec.colorBy !== 'category') {
    throw new Error('category-points requires categorical color');
  }
  const style =
    effect === 'category-points' ? { ...spec, effect: 'points', colorBy: 'category' } : { ...spec, effect };
  let active,
    filter,
    disposed = false;
  function replace(nextData, nextTheme, projection) {
    if (disposed) throw new Error('Layer is already destroyed');
    if (!['light', 'dark'].includes(nextTheme)) throw new Error('Unsupported theme');
    const projected = projection ?? projectMapData(nextData, { provider, region });
    const source = new Map(nextData.features.map((item) => [item.id, item]));
    let next;
    try {
      next = mountNativeLayer({
        provider,
        map,
        SDK,
        data: projected,
        spec: { ...style, theme: nextTheme },
        onPick: (result) => {
          if (disposed || active?.layer !== next) return;
          const items = result.items.map((item) => source.get(item.id)).filter(Boolean);
          onPick({ ...result, effect, kind: 'features', items, count: items.length });
        },
      });
      if (filter) next.setFilter((item) => filter(source.get(item.id)));
    } catch (error) {
      next?.destroy();
      onError(error);
      throw error;
    }
    const previous = active;
    active = { layer: next, source, projected };
    data = nextData;
    theme = nextTheme;
    previous?.layer.destroy();
    return next.ready;
  }
  replace(data, theme, initialProjection);
  return {
    get ready() {
      return active.layer.ready;
    },
    get legend() {
      return active.layer.legend;
    },
    setData(next) {
      return replace(next, theme);
    },
    setTheme(next) {
      return replace(data, next, active.projected);
    },
    setFilter(predicate = () => true) {
      if (disposed) return 0;
      if (typeof predicate !== 'function') throw new Error('Expected a feature predicate');
      try {
        const count = active.layer.setFilter((item) => predicate(active.source.get(item.id)));
        filter = predicate;
        return count;
      } catch (error) {
        // A failed SDK rollback invalidates the underlying overlays and their listeners.
        if (active.layer.inspect().destroyed) disposed = true;
        onError(error);
        throw error;
      }
    },
    inspect() {
      return { ...active.layer.inspect(), id, effect, theme, destroyed: disposed };
    },
    destroy() {
      if (disposed) return;
      disposed = true;
      active.layer.destroy();
    },
  };
}
