// UI helper for switching between spec-based components on the same normalized data.
// Keep the previous map visible until the next component is ready.
export function createSwitcher(
  mount,
  map,
  data,
  { provider = 'maplibre', prefix = 'geo-viz', onPick = () => {}, onError = () => {}, timeoutMs = 15000 } = {}
) {
  let active = null,
    pending = null,
    sequence = 0,
    destroyed = false;
  return {
    get active() {
      return active;
    },
    async show(spec) {
      if (destroyed) return null;
      if (Object.hasOwn(spec, 'provider'))
        throw Error('Select provider on the switcher, not on the effect spec');
      const request = ++sequence;
      pending?.destroy();
      pending = null;
      const effect =
        spec.effect === 'points' && spec.colorBy === 'category' ? 'category-points' : spec.effect;
      const candidate = mount(map, {
        effect,
        provider,
        data,
        id: `${prefix}-${request}`,
        theme: spec.theme,
        spec: { ...spec, effect },
        onError,
        onPick: (result) => {
          if (active === candidate) onPick(result);
        },
      });
      pending = candidate;
      let timer;
      let ok;
      try {
        ok = await Promise.race([
          candidate.ready,
          new Promise((resolve) => {
            timer = setTimeout(() => resolve(false), timeoutMs);
          }),
        ]);
      } catch (error) {
        if (pending === candidate) pending = null;
        candidate.destroy();
        throw error;
      } finally {
        clearTimeout(timer);
      }
      if (destroyed || request !== sequence) {
        candidate.destroy();
        return null;
      }
      pending = null;
      if (!ok) {
        candidate.destroy();
        throw Error('New map layer did not become ready; previous layer retained.');
      }
      const previous = active;
      active = candidate;
      previous?.destroy();
      return active;
    },
    destroy() {
      destroyed = true;
      sequence++;
      pending?.destroy();
      active?.destroy();
      pending = null;
      active = null;
    },
  };
}
