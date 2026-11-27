import type { ArSceneStatus } from './ar-scene.ios';

// AR is iOS-only for now (ARKit). Web and Android get a screen that says so.
export type { ArSceneStatus };

export function useArScene() {
  const status: ArSceneStatus = { supported: false, tracking: 'unavailable', placed: 0 };
  return { scene: null, status, clear: () => {} };
}
