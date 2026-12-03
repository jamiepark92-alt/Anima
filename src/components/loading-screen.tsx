import { Image } from 'expo-image';
import { useEffect, useState } from 'react';
import { StyleSheet } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

const ORB = require('@/assets/images/orb/orb-dots.png');
// Long enough to register the mark, short enough not to hold anyone up.
const HOLD_MS = 1200;
const FADE_MS = 400;

// The launch screen: the Anima orb on black, fading into the app.
export function LoadingScreen() {
  const [shown, setShown] = useState(true);
  const opacity = useSharedValue(1);

  useEffect(() => {
    opacity.value = withDelay(
      HOLD_MS,
      withTiming(0, { duration: FADE_MS }, (finished) => {
        if (finished) scheduleOnRN(setShown, false);
      }),
    );
  }, [opacity]);

  const fade = useAnimatedStyle(() => ({ opacity: opacity.value }));

  if (!shown) return null;
  return (
    <Animated.View
      style={[styles.screen, fade]}
      pointerEvents="none"
      accessible
      accessibilityLabel="Anima is loading">
      <Image source={ORB} style={styles.orb} contentFit="contain" />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  screen: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#000000',
  },
  orb: {
    width: 140,
    height: 138,
  },
});
