// Shared page semantics. Pure functions keep the UI and tests on one contract.
export function formatMetric(value, locale = globalThis.document?.documentElement?.lang || 'zh-CN') {
  if (typeof value !== 'number' || !Number.isFinite(value))
    return locale.startsWith('en') ? 'Not provided' : '未提供';
  return new Intl.NumberFormat(
    locale,
    Math.abs(value) > 0 && Math.abs(value) < 0.001
      ? { maximumSignificantDigits: 3 }
      : { maximumFractionDigits: 3 }
  ).format(value);
}
export function snapshotLabels(features) {
  return [...new Set(features.map((feature) => feature.properties.__viz.snapshot).filter((v) => v != null))];
}
export function matchesFeature(
  feature,
  { category = '', query = '', from = '', to = '', snapshot = '' } = {}
) {
  const v = feature.properties.__viz,
    day = v.time?.slice(0, 10);
  return (
    (!snapshot || v.snapshot === snapshot) &&
    (!category || v.category === category) &&
    (!query || (v.label || feature.id).toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())) &&
    (!(from || to) || (!!day && (!from || day >= from) && (!to || day <= to)))
  );
}
export function summarizeFeatures(features, aggregation = 'none') {
  const values = features
    .map((f) => f.properties.__viz.value)
    .filter((v) => typeof v === 'number' && Number.isFinite(v));
  const sum = values.reduce((a, b) => a + b, 0);
  return {
    count: features.length,
    valid: values.length,
    missing: features.length - values.length,
    zero: values.filter((v) => v === 0).length,
    aggregate:
      values.length && aggregation !== 'none' && Number.isFinite(sum)
        ? aggregation === 'mean'
          ? sum / values.length
          : sum
        : null,
  };
}
export function bubbleLegendSamples(maxAbs, maxRadius = 28) {
  return maxAbs > 0
    ? [0.0625, 0.25, 1].map((f) => ({ value: maxAbs * f, radius: maxRadius * Math.sqrt(f) }))
    : [];
}
export function continuousGradient(scale) {
  const [lo, hi] = [scale.domain[0], scale.domain.at(-1)];
  if (lo === hi) return scale.colors[0];
  return `linear-gradient(90deg,${scale.colors.map((c, i) => `${c} ${((scale.domain[i] - lo) / (hi - lo)) * 100}%`).join(',')})`;
}

export function heatLegendGradient(stops) {
  return `linear-gradient(90deg,${stops.map(([value, color]) => `${color} ${value * 100}%`).join(',')})`;
}
