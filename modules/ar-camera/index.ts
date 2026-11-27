import { requireNativeModule, requireNativeView } from 'expo';
import type { Ref } from 'react';
import type { ViewProps } from 'react-native';

export type TrackingState = 'normal' | 'limited' | 'unavailable';

export type ArCameraViewRef = {
  clear: () => Promise<void>;
};

export type ArCameraViewProps = ViewProps & {
  ref?: Ref<ArCameraViewRef>;
  onPlaced?: (event: { nativeEvent: { count: number } }) => void;
  onTrackingChange?: (event: { nativeEvent: { state: TrackingState } }) => void;
};

// iOS only. Import this file from `.ios.tsx` code so other platforms never load it.
export const ArCameraModule = requireNativeModule<{ isSupported(): boolean }>('ArCamera');
export const ArCameraView = requireNativeView<ArCameraViewProps>('ArCamera');
