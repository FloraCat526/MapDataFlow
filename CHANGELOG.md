# Changelog

## Unreleased

- Expose eight map presets under `basemap.style` and preserve explicit basemaps when switching UI themes. Use `satellite` for EOxCloudless 2016 on MapLibre or Mapbox Satellite on Mapbox. Choose `dots` for a land pattern sampled from the provider’s water features.
- Customize map dots through `basemap.dots` and adjust them in place with `setDots()`. Choose a classic, pixel, white or glow preset and override shape, size, spacing, layout, colors, opacity and glow.
- Consolidate scatter color modes under `points` and `colorBy`. Migrate categorical and numeric scatter requests to `colorBy: "category"` and `colorBy: "value"`.
- Support 16 map layers with MapLibre and Mapbox, including columns, density surfaces, square bins, directional flow and timestamped tracks. Add snapshot selection, size and width mapping, and native bubble symbols.

- Add the `atlas-stars` relief style and optional Chinese and English place names. Use `labels` to select countries, cities or both, and `setLabels` to change them without rebuilding data layers.
- Expose nine globe layers on six globe styles. Use `effectLabels` in the globe provider catalog for display names. Counts, sums, means and extrema in H3 cells use `hexagon` (蜂窝热力柱).
- Use `column` with an explicit `valueField` for narrow event markers. Configure peaks on `heat-surface` with `threshold`, `heightScale` and `sharpness`. See the [globe guide](references/globe-components.md).
- Animate bubbles and pulse points continuously. Columns, raised heat surfaces and H3 columns rise once and honor pause, resume and reduced motion in generated pages.

- Provider catalog v2 lists only component IDs under `effects`. See `videoTemplates` for `scene` and `geojson` support. Generated projects use `SceneComposition` and `GeoJSONComposition` as their Remotion IDs.
- Organize the JavaScript runtime under `src/`, Python generators under `scripts/mapdataflow/` and HTML and video templates under `templates/`. Keep static gallery images and the shared logo in `examples/assets/`.
- Each domain exports `COMPONENTS` and `createViz`. Public classes follow the effect ID, for example `map.FlightViz`, `globe.FlightViz` and `scene.NarrativeViz`.
- Use `scripts/list_providers.py` for the capability catalog, `scripts/validate_scene.py` for scene validation and `scripts/build_geojson_video.py` for GeoJSON video projects. The CLI and Skill identifiers stay `geo-data-viz`.
- Generate the installed Skill from the npm file allowlist. Check the archive, installed modules and browser controls in the regression suite.
- Breaking change. Import `map`, `globe` and `scene` from `src/index.mjs` or use the corresponding domain entry point. Use `map.createProviderMap` for SDK loading and camera controls, `map.createViz` for layers and `map.createVizSwitcher` for switching effects.
- Generate all HTML with `scripts/build_visual_html.py DATA --spec REQUEST.json --out PAGE.html`. Set `domain` and `effect` in the request. The domain-specific HTML commands have been removed. Maps, itineraries and timelines accept `--basemap`. Narratives accept `--media-root`.
- Share one logo between the README and the standalone gallery. Load highway observations directly from the original CSV.
- Split map exports by renderer and share video configuration, frame readiness and render records across both video project generators.

## 0.4.0 — 2026-11-14

- Add a native Remotion + MapLibre project generator for GeoJSON overviews, observed tracks, and timed event playback. Keep the existing scene JSON video workflow and ship both templates with the installer.
- Improve globe hover, scale legends, mobile layout, and reduced-motion controls.
- Allow public data research on explicit request, with source and license tracking. Scene tools now require an explicit provider configuration or `--token-env` for credentials.

## 0.3.0 — 2026-10-15

- Add independent Globe.GL flight, choropleth and event-spike components with an HTML generator.
- Add itinerary, story timeline and scene narrative components, with optional Remotion video-project generation.
- Provide 13 flat-map visualization components through a shared selection API, including glow, radar and hexagon effects.
- Include shared basemap configuration for authorized imagery and terrain, plus MapTiler, Cesium and static-map scene targets.

- Match exact CRS identifiers and standard named CRS declarations; reject lookalike codes.
- Share heatmap density stops with legends; distinguish count and weighted density.
- Use language-neutral threshold labels and honor reduced motion for cluster expansion.

- Adopt MIT licensing; include the license in installed skills and generated HTML comments.

- Validate unknown visualSpec fields with spelling hints; hide record lists by default.
- Add Chinese/English template copy and locale-aware number formatting.
- Recover transient resource status after tiles are ready; preserve authorization errors and offer page reload retry.

- Default keyless MapLibre/OpenFreeMap generation with explicit provider/credential routing.
- Native GL recipes, official Loca/MapVGL starter recipes, CRS conflict handling and field-specific numeric parsing.
- Dark/light themes with state preservation and failed-style recovery.
- Explore, presentation and report layouts, collapsible panels and a mobile bottom drawer.
- Effect-specific explanations, current-filter summaries, search/date/category filters, accessible record lists and explicitly selected scalar detail fields.
- Graphical size/color/density legends with fixed full-data scales. Native position marks keep very small proportional bubbles discoverable; point selection survives theme reload.
- Shared page semantics and regression fixes.

Browser acceptance and remaining provider/host checks are recorded in references/verification.md.
