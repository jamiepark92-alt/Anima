import { useRef, useState } from 'react';
import { StyleSheet } from 'react-native';

import {
  ArCameraModule,
  ArCameraView,
  type ArCameraViewRef,
  type TrackingState,
} from '../../modules/ar-camera';

export type ArSceneStatus = { supported: boolean; tracking: TrackingState; placed: number };

export function useArScene() {
  const ref = useRef<ArCameraViewRef>(null);
  const [tracking, setTracking] = useState<TrackingState>('limited');
  const [placed, setPlaced] = useState(0);
  const status: ArSceneStatus = { supported: ArCameraModule.isSupported(), tracking, placed };

  const scene = (
    <ArCameraView
      ref={ref}
      style={StyleSheet.absoluteFill}
      onPlaced={(event) => setPlaced(event.nativeEvent.count)}
      onTrackingChange={(event) => setTracking(event.nativeEvent.state)}
    />
  );

  return { scene, status, clear: () => ref.current?.clear() };
}
