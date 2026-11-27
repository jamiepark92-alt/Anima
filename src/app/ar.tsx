import { router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon } from '@/components/icon';
import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';
import { useArScene } from '@/ar/ar-scene';

const ON_DARK = '#FFFFFF';
const CHIP = 'rgba(30, 30, 30, 0.55)';

// Step 1 of the AR camera: tap the sky to place a plane that stays pinned to the world.
export default function ArScreen() {
  const insets = useSafeAreaInsets();
  const { scene, status, clear } = useArScene();

  const hint = !status.supported
    ? 'AR needs an iPhone with ARKit.'
    : status.tracking !== 'normal'
      ? 'Move your phone slowly to start tracking'
      : status.placed === 0
        ? 'Tap the sky to place a plane'
        : 'Walk around: the plane stays where you put it';

  return (
    <View style={styles.screen}>
      <StatusBar style="light" />
      {scene}

      <View
        style={[styles.overlay, { paddingTop: insets.top + Spacing.two, paddingBottom: insets.bottom + Spacing.four }]}
        pointerEvents="box-none">
        <View style={styles.top} pointerEvents="box-none">
          <Pressable
            onPress={() => router.back()}
            accessibilityRole="button"
            accessibilityLabel="Close AR camera"
            style={styles.round}>
            <Icon name="close" color={ON_DARK} />
          </Pressable>
          {status.placed > 0 && (
            <Pressable
              onPress={clear}
              accessibilityRole="button"
              accessibilityLabel="Remove planes"
              style={styles.round}>
              <Icon name="remove" color={ON_DARK} />
            </Pressable>
          )}
        </View>

        <View style={styles.chip} pointerEvents="none">
          <ThemedText style={styles.chipText} accessibilityLiveRegion="polite">
            {hint}
          </ThemedText>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: '#000000',
  },
  overlay: {
    ...StyleSheet.absoluteFill,
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.four,
  },
  top: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  round: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: CHIP,
  },
  chip: {
    alignSelf: 'center',
    paddingHorizontal: Spacing.four,
    paddingVertical: Spacing.two,
    borderRadius: 999,
    backgroundColor: CHIP,
  },
  chipText: {
    color: ON_DARK,
  },
});
