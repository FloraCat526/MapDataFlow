import {SceneNarrativeViz} from './scene-narrative.mjs';
import {StoryTimelineLayer} from './story-timeline.mjs';
import {TravelItineraryLayer} from './travel-itinerary.mjs';

export {SceneNarrativeViz, StoryTimelineLayer, TravelItineraryLayer};
export {
  createSceneFrameGuard,
  createSceneTarget,
  normalizeScene,
  sampleScene,
  sceneResourceUrl,
} from './scene-narrative.mjs';
export {waitForSceneMapFrame} from '../../shared/map-frame.mjs';
export {normalizeStory} from './story-timeline.mjs';
export {itineraryGeoJSON, normalizeItinerary} from './travel-itinerary.mjs';

export const SCENE_COMPONENTS = Object.freeze({
  itinerary: TravelItineraryLayer,
  story: StoryTimelineLayer,
  narrative: SceneNarrativeViz,
});
