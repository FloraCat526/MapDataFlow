export function optionsFor(effect, options) {
  const {
    data,
    provider = 'maplibre',
    id,
    theme = 'dark',
    onPick = () => {},
    onError = () => {},
    spec = {},
    ...effectOptions
  } = options;
  if (data == null) throw Error(`${effect} requires data`);
  if (typeof onPick !== 'function' || typeof onError !== 'function')
    throw Error('Callbacks must be functions');
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) throw Error('spec must be an object');
  if (Object.hasOwn(spec, 'provider')) throw Error('Pass provider at the top level, outside the effect spec');
  if (spec?.effect && spec.effect !== effect) throw Error('Viz effect conflicts with spec.effect');
  return { data, provider, id, theme, onPick, onError, spec, effectOptions };
}

export class MapComponent {
  get legend() {
    return this.layer.legend ?? null;
  }
  setData(data) {
    return this.layer.setData(data);
  }
  setFilter(predicate) {
    return this.layer.setFilter(predicate);
  }
  setTheme(theme) {
    return this.layer.setTheme(theme);
  }
  inspect() {
    return { ...this.layer.inspect(), effect: this.constructor.effect };
  }
  destroy() {
    return this.layer.destroy();
  }
}

export function instantiateViz(registry, map, { effect, ...options }) {
  if (!Object.hasOwn(registry, effect)) throw Error(`Unknown visualization: ${effect}`);
  return new registry[effect](map, options);
}
