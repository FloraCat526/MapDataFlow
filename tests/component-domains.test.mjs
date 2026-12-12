import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import test from 'node:test';
import {COMPONENTS, map, globe, scene, getCapabilities} from '../assets/components/index.mjs';

test('the domain registries agree with the Python generators and keep flight scoped', () => {
  const supported = JSON.parse(execFileSync('python3', ['-c', [
    'import json',
    'from build_visual_html import VIZ_EFFECTS',
    'from build_globe_html import GLOBE_EFFECTS',
    'print(json.dumps(dict(map=VIZ_EFFECTS, globe=GLOBE_EFFECTS)))',
  ].join('\n')], {cwd: new URL('../scripts/', import.meta.url), encoding: 'utf8'}));

  assert.deepEqual(Object.keys(COMPONENTS), ['map', 'globe', 'scene']);
  assert.equal(COMPONENTS.map, map.VIZ_COMPONENTS);
  assert.equal(COMPONENTS.globe, globe.GLOBE_COMPONENTS);
  assert.equal(COMPONENTS.scene, scene.SCENE_COMPONENTS);
  assert.equal(COMPONENTS.map.flight, map.FlyLineViz);
  assert.equal(COMPONENTS.globe.flight, globe.GlobeFlightLayer);
  assert.deepEqual(COMPONENTS.scene, {
    itinerary: scene.TravelItineraryLayer,
    story: scene.StoryTimelineLayer,
    narrative: scene.SceneNarrativeViz,
  });
  for (const [domain, effects] of Object.entries(supported)) {
    assert.deepEqual(Object.keys(COMPONENTS[domain]).sort(), effects.sort());
  }
  assert.ok(Object.isFrozen(COMPONENTS));
  for (const registry of Object.values(COMPONENTS)) {
    assert.ok(Object.isFrozen(registry));
    for (const Type of Object.values(registry)) assert.equal(typeof Type, 'function');
  }
});

test('legacy modules resolve to the same constructors and helpers', async () => {
  const paths = {
    visualizations: 'map/index',
    'maplibre-effects': 'map/maplibre-effects',
    'point-glow': 'map/point-glow',
    'globe-effects': 'globe/index',
    'travel-itinerary': 'scene/travel-itinerary',
    'story-timeline': 'scene/story-timeline',
    'scene-narrative': 'scene/scene-narrative',
  };
  for (const [old, current] of Object.entries(paths)) {
    const legacy = await import('../assets/components/' + old + '.mjs');
    const canonical = await import('../assets/components/' + current + '.mjs');
    for (const name of Object.keys(canonical)) assert.equal(legacy[name], canonical[name], old + ': ' + name);
  }
});

test('catalog entries refer to real components and preserve class names', async () => {
  const catalog = await getCapabilities();
  for (const [domain, registry] of Object.entries(COMPONENTS)) {
    const names = Object.values(catalog[domain].providers).flatMap(entry => entry.effects);
    assert.deepEqual(new Set(names.filter(name => name !== 'native-remotion')), new Set(Object.keys(registry)));
  }
});

test('a provider cannot be silently ignored inside a layer spec', async () => {
  const spec = {effect: 'points', provider: 'amap'};
  assert.throws(() => map.createViz({}, {effect: 'points', spec, data: {}}), /provider/);
  await assert.rejects(map.createVizSwitcher({}, {}).show(spec), /provider/);
});
