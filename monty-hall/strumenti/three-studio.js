/*
 * Elenco dei pezzi di Three.js usati dallo studio. Genera lib/three-studio.min.js con:
 *   npm install three@0.160.0 esbuild@0.21.5
 *   npx esbuild strumenti/three-studio.js --bundle --minify --format=iife --global-name=THREE --outfile=lib/three-studio.min.js
 */
export * from 'three';
export { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
export { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
export { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
export { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
export { Reflector } from 'three/examples/jsm/objects/Reflector.js';
export { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
export { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
export { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
