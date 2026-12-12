import { NarrativeViz } from './narrative.mjs';
import { StoryViz } from './story.mjs';
import { ItineraryViz } from './itinerary.mjs';

export { NarrativeViz, StoryViz, ItineraryViz };
export { createSceneFrameGuard, createSceneTarget } from './target.mjs';
export { normalizeScene, sampleScene, sceneResourceUrl } from './plan.mjs';
export { waitForSceneMapFrame } from '../shared/map-frame.mjs';
export { normalizeStory } from './story.mjs';
export { itineraryGeoJSON, normalizeItinerary } from './itinerary.mjs';

export const COMPONENTS = Object.freeze({
  itinerary: ItineraryViz,
  story: StoryViz,
  narrative: NarrativeViz,
});

// Itineraries and stories attach to a map. Narratives use a scene target.
export function createViz(target, { effect, ...options } = {}) {
  if (!Object.hasOwn(COMPONENTS, effect)) throw new Error(`Unknown scene visualization: ${effect}`);
  return new COMPONENTS[effect](target, options);
}
