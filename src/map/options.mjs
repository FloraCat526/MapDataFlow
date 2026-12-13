import mapOptionSchema from './options.json' with { type: 'json' };

// The JS factory and the HTML generator use the same option names and inclusive ranges.
const mapColor = (value) => typeof value === 'string' && /^#[\da-f]{6}$/i.test(value);
function validMapOption(rule, value) {
  if (Array.isArray(rule)) return rule.includes(value);
  if (rule === 'zoomRadius')
    return (
      Array.isArray(value) &&
      value.length >= 2 &&
      value.length <= 25 &&
      value.every(
        (pair, i) =>
          Array.isArray(pair) &&
          pair.length === 2 &&
          Number.isFinite(pair[0]) &&
          pair[0] >= 0 &&
          pair[0] <= 24 &&
          (!i || pair[0] > value[i - 1][0]) &&
          Number.isFinite(pair[1]) &&
          pair[1] > 0 &&
          pair[1] <= 100
      )
    );
  if (rule === 'boolean') return typeof value === 'boolean';
  if (rule === 'field')
    return (
      typeof value === 'string' &&
      !!value.trim() &&
      !value.startsWith('__') &&
      !['constructor', 'prototype'].includes(value)
    );
  if (rule === 'color') return mapColor(value);
  if (rule === 'colors')
    return Array.isArray(value) && value.length >= 2 && value.length <= 12 && value.every(mapColor);
  return (
    Number.isFinite(value) &&
    (!rule.integer || Number.isInteger(value)) &&
    (rule.exclusive ? value > rule.min : value >= rule.min) &&
    (rule.max === undefined || value <= rule.max)
  );
}
export function validateMapOptions(effect, spec, strict = false) {
  const fields = mapOptionSchema.effects[effect];
  if (!fields) throw Error('Unknown map effect');
  for (const [key, value] of Object.entries(spec)) {
    if (key === 'deck' && effect === 'flight') continue;
    if (!fields.includes(key)) {
      if (
        strict ||
        (Object.hasOwn(mapOptionSchema.options, key) &&
          !['color', 'lineWidth', 'weight', 'heightScale', 'opacity'].includes(key))
      )
        throw Error(`Unknown ${effect} spec option: ${key}`);
      continue;
    }
    if (effect === 'pulse' && key === 'color' && Array.isArray(value) && value.length) continue;
    if (!validMapOption(mapOptionSchema.options[key], value)) throw Error(`Invalid ${effect} option ${key}`);
  }
  if (
    effect === 'radar' &&
    ((spec.radiusMeters ?? 18000) < 100 ||
      (spec.period ?? 6000) < 2000 ||
      (spec.period ?? 6000) > 30000 ||
      (spec.opacity ?? 0.58) <= 0)
  )
    throw Error('Invalid radar radius, period or opacity');
  if (effect === 'heat-surface' && (!spec.weight || (spec.weight === 'count' && spec.valueField)))
    throw Error('Choose count or value weighting explicitly');
  if (
    effect === 'bubble' &&
    spec.sizeMode !== undefined &&
    !['nonnegative', 'absolute'].includes(spec.sizeMode)
  )
    throw Error('Invalid bubble sizeMode');
  if (
    effect === 'line' &&
    ['minLineWidth', 'widthMaxValue', 'missingLineWidth'].some((key) => key in spec) &&
    spec.widthBy !== 'value'
  )
    throw Error('Width mapping options need widthBy value');
  if (effect === 'heatmap' && spec.heatRadiusStops && spec.heatRadius !== undefined)
    throw Error('Choose heatRadius or heatRadiusStops');
  if (effect === 'points') {
    if (spec.minRadius !== undefined && spec.sizeBy !== 'value') throw Error('minRadius needs sizeBy value');
    if ((spec.minRadius ?? 0) > (spec.pointRadius ?? 5)) throw Error('minRadius exceeds pointRadius');
    if (
      spec.blendMode === 'additive' &&
      ((spec.pointShape ?? 'circle') !== 'circle' || spec.strokeWidth || spec.strokeColor)
    )
      throw Error('Additive points require circles without outlines');
  }
  if (
    (effect === 'line' || effect === 'flight') &&
    (spec.minLineWidth ?? 0) > (spec.lineWidth ?? (effect === 'flight' ? 1.5 : 3))
  )
    throw Error('minLineWidth exceeds lineWidth');
  if (effect === 'line' && spec.gradient && ((spec.colorBy ?? 'constant') !== 'constant' || spec.color))
    throw Error('Choose a path gradient or feature colors');
  if (effect === 'flight' && spec.minLineWidth !== undefined && !spec.widthField)
    throw Error('minLineWidth needs widthField');
}
