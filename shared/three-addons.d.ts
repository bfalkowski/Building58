// The three.js add-ons the page loads as scripts (office/look.js loads them from the CDN, and
// office/baked/export.js from node_modules). At r128 such a script puts its class on the global THREE, so
// these name each one on THREE with its type from @types/three.
import 'three';

declare module 'three' {
  export const GLTFLoader: typeof import('three/examples/jsm/loaders/GLTFLoader').GLTFLoader;
  export const GLTFExporter: typeof import('three/examples/jsm/exporters/GLTFExporter').GLTFExporter;
  export const EffectComposer: typeof import('three/examples/jsm/postprocessing/EffectComposer').EffectComposer;
  export const RenderPass: typeof import('three/examples/jsm/postprocessing/RenderPass').RenderPass;
  export const UnrealBloomPass: typeof import('three/examples/jsm/postprocessing/UnrealBloomPass').UnrealBloomPass;
  export const ShaderPass: typeof import('three/examples/jsm/postprocessing/ShaderPass').ShaderPass;
}
