import { globeAlpha } from '../options.mjs';

export function drawAreas(layer, { rows, style, encode }) {
  return {
    polygons: rows.map((row, i) => {
      const encoded = encode(row, i);
      const color = row.value === null ? style.missingColor : encoded.color;
      return {
        layer,
        row,
        value: row.value,
        height: encoded.height,
        color: globeAlpha(color, style.opacity),
        side: globeAlpha(style.sideColor ?? color, style.opacity * 0.82),
        stroke: style.strokeColor ? globeAlpha(style.strokeColor, style.opacity) : null,
      };
    }),
  };
}
