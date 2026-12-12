import React from 'react';
import { Composition, registerRoot } from 'remotion';
import { GeoJSONComposition } from './GeoJSONComposition.jsx';
import config from './project-config.json';
const Root = () => (
  <Composition
    id="GeoJSONComposition"
    component={GeoJSONComposition}
    durationInFrames={config.durationInFrames}
    fps={config.fps}
    width={config.width}
    height={config.height}
  />
);
registerRoot(Root);
