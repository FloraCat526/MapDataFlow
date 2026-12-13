import globeRules from './options.json' with { type: 'json' };

export const GLOBE_VERSION = '2.46.2';
export const GLOBE_STYLES = Object.freeze([...globeRules.surfaces]);
export const globeViewRules = globeRules.view;
export const globeLabelRules = globeRules.labels;
export const globeGroup = (effect) =>
  Object.hasOwn(globeRules.groups, effect) ? globeRules.groups[effect] : null;
const globeHex = (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
const within = (v, lo, hi) => Number.isFinite(v) && lo <= v && v <= hi;

export function acceptsGlobeOption(rule, value) {
  if (rule === 'color') return globeHex(value);
  if (rule === 'boolean') return typeof value === 'boolean';
  if (rule === 'palette')
    return Array.isArray(value) && value.length > 0 && value.length <= 16 && value.every(globeHex);
  const [kind, lo, hi] = rule;
  if (kind === 'range')
    return Array.isArray(value)
      ? value.length === 2 && value.every((v) => within(v, lo, hi))
      : within(value, lo, hi);
  if (kind === 'integer') return Number.isInteger(value) && within(value, lo, hi);
  return typeof kind === 'string' ? rule.includes(value) : within(value, kind, lo);
}

export function checkGlobeStyle(effect, style) {
  if (!style || typeof style !== 'object' || Array.isArray(style))
    throw Error('Globe style must be an object');
  const group = globeGroup(effect);
  if (!group && effect !== 'surface') throw Error('Unknown globe visualization: ' + effect);
  const keys = group ? ['common', group] : ['surface'];
  if (group) keys.push('metric');
  if (['point', 'column', 'flight'].includes(group)) keys.push('glow');
  if (globeRules.riseEffects.includes(effect)) keys.push('rise');
  if (group && effect !== group && Object.hasOwn(globeRules, effect)) keys.push(effect);
  const rules = Object.assign({}, ...keys.map((key) => globeRules[key]));
  for (const [key, value] of Object.entries(style)) {
    if (!Object.hasOwn(rules, key) || !acceptsGlobeOption(rules[key], value))
      throw Error(`Invalid ${effect} style.${key}`);
  }
  if (effect === 'flight' && style.altitude != null && style.arcScale != null)
    throw Error('Choose altitude or arcScale');
  if (style.color !== undefined) {
    if (style.colors !== undefined) throw Error('Choose color or colors');
    const { color, ...rest } = style;
    style = { ...rest, colors: [color] };
  }
  return Object.fromEntries(Object.entries(style).map(([k, v]) => [k, Array.isArray(v) ? [...v] : v]));
}

export function validateAccessor(effect, key, value) {
  const group = globeGroup(effect);
  const rule = globeRules[group][key];
  if (!Number.isFinite(value) || !acceptsGlobeOption(rule, value))
    throw Error('Invalid ' + key + ' for ' + effect);
}

export const globePalettes = Object.freeze({
  point: ['#74baff', '#adccff', '#e3eaff'],
  pulse: ['#ab80ff', '#e0baff'],
  column: ['#82deff', '#338aff', '#4155c9'],
  heat: ['#242551', '#6c4789', '#e47980', '#ffbf88'],
  region: ['#345d79', '#f1c871', '#ee7255'],
  hexagon: ['#bcf3ff', '#6bc9ff', '#3082d8', '#16499c'],
});
for (const palette of Object.values(globePalettes)) Object.freeze(palette);

export const GLOBE_POPULATION_COLORS = globePalettes.region;
export const globeColorBytes = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
export const globeAlpha = (hex, alpha) => `rgba(${globeColorBytes(hex).join(',')},${alpha})`;
export const globeRange = (range, t) => (Array.isArray(range) ? range[0] + t * (range[1] - range[0]) : range);
export const clampUnit = (x) => Math.max(0, Math.min(1, x));
export function globeColor(colors, t) {
  if (colors.length === 1) return colors[0];
  const x = clampUnit(t) * (colors.length - 1),
    i = Math.min(colors.length - 2, Math.floor(x));
  const a = globeColorBytes(colors[i]),
    b = globeColorBytes(colors[i + 1]);
  return (
    '#' +
    a
      .map((v, k) =>
        Math.round(v + (b[k] - v) * (x - i))
          .toString(16)
          .padStart(2, '0')
      )
      .join('')
  );
}
export function globeScale(rows, { minValue, maxValue }, scale) {
  let lo = Infinity,
    hi = -Infinity;
  for (const { value } of rows)
    if (Number.isFinite(value)) {
      lo = Math.min(value, lo);
      hi = Math.max(value, hi);
    }
  const min = minValue ?? (lo === Infinity ? 0 : lo),
    max = maxValue ?? (hi === -Infinity ? 1 : hi);
  if (
    !Number.isFinite(min) ||
    !Number.isFinite(max) ||
    min > max ||
    (min === max && minValue != null && maxValue != null)
  )
    throw Error('Globe metric range must increase');
  const transform = scale === 'log' ? (v) => Math.log1p(v) : scale === 'sqrt' ? Math.sqrt : (v) => v;
  if (scale !== 'linear' && (lo < 0 || min < 0))
    throw Error('Nonlinear globe scales need nonnegative values');
  const start = transform(min),
    span = transform(max) - start;
  return {
    min,
    max,
    ratio: (value) => (value == null ? 0 : span === 0 ? 0.5 : clampUnit((transform(value) - start) / span)),
  };
}
