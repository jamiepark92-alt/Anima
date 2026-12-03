import { CameraView, useCameraPermissions, useMicrophonePermissions } from 'expo-camera';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useIsFocused } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import {
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon } from '@/components/icon';
import { ThemedText } from '@/components/themed-text';
import { Pill } from '@/components/ui';
import { Colors, Gutter, MaxContentWidth, Spacing, TabBarSpace } from '@/constants/theme';
import { DEFAULT_STYLE, readStyle } from '@/avatar/style';
import { LIVE_STYLE_SUPPORTED, LiveStyle } from '@/camera/live-style';
import { makeId, useStudio } from '@/state/studio';
import { formatTime } from '@/video/timing';

// Clips are capped at 15 seconds; the timer counts down to show what's left.
const MAX_SECONDS = 15;
// expo-camera doesn't record video in the browser.
const CAN_RECORD = Platform.OS !== 'web';

// The viewfinder is always dark, whatever the app theme, like the system camera.
const ON_DARK = '#FFFFFF';
const ACCENT = '#FFD60A';
const CHIP = '#1C1C1E';
const RAISED = '#2A2A2A';
// The shutter's orb: dots while ready, a glowing ball while recording.
const ORB_READY = require('@/assets/images/orb/orb-dots.png');
const ORB_RECORDING = require('@/assets/images/orb/orb-glow.png');
// A dot grid stands in for the view until the camera is on.
const GRID = require('@/assets/images/orb/camera-grid.png');
const GRID_RATIO = 376 / 626;

// expo-camera's zoom prop is 0–1 on a log scale up to the device's own maximum, which
// JS can't read. These assume a typical iPhone maximum, so 2× and 5× are approximate.
const ASSUMED_MAX_ZOOM = 123.75;
const ZOOMS = [1, 2, 5].map((factor) => ({
  factor,
  value: Math.log(factor) / Math.log(ASSUMED_MAX_ZOOM),
}));

type Pin = { id: string; uri: string; x: number; y: number };

// Native press events report locationX/Y; on web the press is a mouse click with offsetX/Y.
function tapPoint(event: object) {
  const e = event as {
    locationX?: number;
    locationY?: number;
    offsetX?: number;
    offsetY?: number;
  };
  return { x: e.locationX ?? e.offsetX ?? 0, y: e.locationY ?? e.offsetY ?? 0 };
}
const PIN_SIZE = 84;

export default function CameraScreen() {
  const insets = useSafeAreaInsets();
  const window = useWindowDimensions();
  const { setShots, props, artworks, overrides } = useStudio();
  // The user's Character style, read from their artwork, for styling objects live.
  const style = useMemo(
    () => ({
      ...(artworks.length ? readStyle(artworks.map((a) => a.sample)) : DEFAULT_STYLE),
      ...overrides,
    }),
    [artworks, overrides],
  );
  const finderRef = useRef<ComponentRef<typeof View>>(null);
  // In style mode a tap picks an object to restyle instead of pinning a prop.
  // Object styling has no button in this design, so tapping always pins a prop.
  const styleMode = false;
  const [stylePoint, setStylePoint] = useState<{ x: number; y: number } | null>(null);
  const camera = useRef<CameraView>(null);
  const isFocused = useIsFocused();
  const [cameraPermission, requestCamera] = useCameraPermissions();
  const [, requestMicrophone] = useMicrophonePermissions();

  const [facing, setFacing] = useState<'front' | 'back'>('front');
  const [zoom, setZoom] = useState(ZOOMS[0]);
  const [torch, setTorch] = useState(false);
  const [ready, setReady] = useState(false);
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [status, setStatus] = useState('');
  // Props pinned to spots on the live view, placed by tapping the screen.
  const [pins, setPins] = useState<Pin[]>([]);
  const [pinAt, setPinAt] = useState<{ x: number; y: number } | null>(null);

  useEffect(() => {
    if (!recording) return;
    const started = Date.now();
    const timer = setInterval(() => setElapsed((Date.now() - started) / 1000), 250);
    return () => clearInterval(timer);
  }, [recording]);

  // Tabs stay mounted, so stop the capture session (and torch) when this one is hidden.
  useEffect(() => {
    if (!isFocused && recording) camera.current?.stopRecording();
  }, [isFocused, recording]);

  // Show the system camera prompt as soon as the screen opens. iOS only shows it once,
  // so after a "Don't Allow" a note points to Settings instead.
  const shouldAsk =
    isFocused && cameraPermission?.status === 'undetermined' && cameraPermission.canAskAgain;
  useEffect(() => {
    if (shouldAsk) requestCamera();
  }, [shouldAsk, requestCamera]);

  const granted = cameraPermission?.granted;

  function tapView(point: { x: number; y: number }) {
    if (!styleMode) {
      setPinAt(point);
      return;
    }
    if (LIVE_STYLE_SUPPORTED) setStylePoint(point);
  }

  // The camera shoots video only, capped at MAX_SECONDS.
  async function shoot() {
    setStatus('');
    if (!CAN_RECORD) {
      setStatus('Video recording needs the iPhone app.');
    } else if (recording) {
      camera.current?.stopRecording();
    } else {
      await record();
    }
  }

  async function record() {
    const microphone = await requestMicrophone();
    if (!microphone.granted) {
      setStatus('Allow the microphone in Settings to record video.');
      return;
    }
    const started = Date.now();
    setElapsed(0);
    setRecording(true);
    try {
      const video = await camera.current?.recordAsync({
        maxDuration: MAX_SECONDS,
      });
      if (video) {
        const seconds = (Date.now() - started) / 1000;
        setShots((current) => [
          ...current,
          { id: makeId(), kind: 'video', uri: video.uri, seconds },
        ]);
      }
    } catch {
      setStatus('That clip did not record. Try again.');
    } finally {
      setRecording(false);
      // Back to the full 30 seconds for the next clip.
      setElapsed(0);
    }
  }

  const canShoot = granted && ready;

  return (
    <View style={styles.root}>
      {isFocused && <StatusBar style="light" />}

      {granted ? (
        <View ref={finderRef} style={styles.viewfinder} pointerEvents="box-none">
          <CameraView
            ref={camera}
            style={StyleSheet.absoluteFill}
            facing={facing}
            mode="video"
            active={isFocused || recording}
            zoom={zoom.value}
            enableTorch={torch}
            onCameraReady={() => setReady(true)}
          />
          <LiveStyle
            finder={finderRef}
            point={styleMode ? stylePoint : null}
            style={style}
            onStatus={setStatus}
            camera={camera}
            facing={facing}
            active={styleMode}
          />
          <Pressable
            onPress={({ nativeEvent }) => tapView(tapPoint(nativeEvent))}
            accessibilityRole="button"
            accessibilityLabel="Pin a prop here"
            accessibilityHint="Tap a spot on the camera view to pin one of your props there"
            style={StyleSheet.absoluteFill}
          />
          {pins.map((pin, i) => (
            <View
              key={pin.id}
              style={[styles.pin, { left: pin.x - PIN_SIZE / 2, top: pin.y - PIN_SIZE / 2 }]}>
              <Image
                source={{ uri: pin.uri }}
                style={StyleSheet.absoluteFill}
                contentFit="contain"
                accessibilityLabel={`Pinned prop ${i + 1}`}
              />
              <Pressable
                onPress={() => setPins((current) => current.filter((p) => p.id !== pin.id))}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel={`Remove pinned prop ${i + 1}`}
                style={styles.pinRemove}>
                <Icon name="close" size={10} color="#FFFFFF" />
              </Pressable>
            </View>
          ))}
          {pinAt && (
            <View
              pointerEvents="none"
              style={[styles.pinTarget, { left: pinAt.x - 14, top: pinAt.y - 14 }]}
            />
          )}
        </View>
      ) : (
        <View style={styles.permission}>
          {/* Turned upright, as on the design, so the grid stays fine. */}
          <View style={styles.gridFrame} pointerEvents="none">
            <Image
              source={GRID}
              style={{
                width: window.height,
                height: Math.max(window.width, window.height * GRID_RATIO),
                transform: [{ rotate: '90deg' }],
              }}
              contentFit="cover"
            />
          </View>
          {cameraPermission && !cameraPermission.canAskAgain && (
            <ThemedText type="caption" style={styles.status}>
              Allow camera access in Settings to shoot.
            </ThemedText>
          )}
        </View>
      )}

      <LinearGradient
        pointerEvents="none"
        colors={['rgba(0, 0, 0, 0)', 'rgba(0, 0, 0, 0.72)']}
        style={styles.shade}
      />

      <View
        style={[
          styles.overlay,
          {
            paddingTop: insets.top + Spacing.two,
            paddingBottom: TabBarSpace + insets.bottom,
          },
        ]}
        pointerEvents="box-none">
        <View style={styles.top} pointerEvents="box-none">
          {Platform.OS === 'ios' && !recording && (
            <Pressable
              onPress={() => router.push('/ar')}
              accessibilityRole="button"
              accessibilityLabel="AR camera"
              accessibilityHint="Opens the AR camera, where you can place effects in the world"
              style={[styles.round, styles.arToggle]}>
              <Icon name="ar" color={ON_DARK} />
            </Pressable>
          )}
          {Platform.OS === 'ios' && !recording && (
            <Pressable
              onPress={() => router.push('/fx')}
              accessibilityRole="button"
              accessibilityLabel="Live FX"
              accessibilityHint="Opens the selfie camera with a fire mask and a fireball in your hand"
              style={[styles.round, styles.fxToggle]}>
              <Icon name="flame" color={ON_DARK} />
            </Pressable>
          )}
          <View style={[styles.timer, recording && styles.timerRecording]}>
            <ThemedText type="timecode" style={styles.onDark} accessibilityLiveRegion="none">
              {formatTime(Math.max(0, Math.ceil(MAX_SECONDS - elapsed))).slice(3)}
            </ThemedText>
          </View>
          {CAN_RECORD && (
            <Pressable
              onPress={() => setTorch(!torch)}
              accessibilityRole="button"
              accessibilityLabel="Light"
              accessibilityState={{ selected: torch }}
              style={[styles.round, styles.torch, torch && styles.roundOn]}>
              <Icon name="light" color={torch ? '#000000' : ON_DARK} />
            </Pressable>
          )}
        </View>

        <View style={styles.frame} pointerEvents="none" />

        <View style={styles.controls} pointerEvents="box-none">
          {status ? (
            <ThemedText type="caption" style={styles.status} accessibilityLiveRegion="polite">
              {status}
            </ThemedText>
          ) : null}

          <View style={styles.zooms} accessibilityRole="radiogroup" accessibilityLabel="Zoom">
            {ZOOMS.map((option) => {
              const selected = option.factor === zoom.factor;
              return (
                <Pressable
                  key={option.factor}
                  onPress={() => setZoom(option)}
                  hitSlop={6}
                  accessibilityRole="radio"
                  accessibilityLabel={`${option.factor} times zoom`}
                  accessibilityState={{ selected }}
                  style={[styles.zoom, selected && styles.zoomSelected]}>
                  <ThemedText
                    type="caption"
                    maxFontSizeMultiplier={1.2}
                    style={[styles.zoomText, selected && styles.accent]}>
                    {selected ? `${option.factor}×` : option.factor}
                  </ThemedText>
                </Pressable>
              );
            })}
          </View>

          <View style={styles.bar}>
            {/* Balances the flip button so the shutter stays centred. */}
            <View style={styles.roundSpacer} />

            <Pressable
              onPress={shoot}
              disabled={!canShoot}
              accessibilityRole="button"
              accessibilityLabel={recording ? 'Stop recording' : 'Start recording'}
              style={({ pressed }) => [
                styles.shutter,
                !canShoot && styles.disabled,
                pressed && styles.pressed,
              ]}>
              <View style={[styles.shutterCore, { backgroundColor: Colors.record }]}>
                {/* The glow orb sits on black, so it's blended to drop the black. */}
                <View style={[styles.orb, recording && styles.orbRecording]}>
                  <Image
                    source={recording ? ORB_RECORDING : ORB_READY}
                    style={StyleSheet.absoluteFill}
                    contentFit="cover"
                  />
                </View>
              </View>
            </Pressable>

            <Pressable
              onPress={() => setFacing(facing === 'front' ? 'back' : 'front')}
              accessibilityRole="button"
              accessibilityLabel="Flip camera"
              style={({ pressed }) => [styles.round, pressed && styles.pressed]}>
              <Icon name="flip" size={24} color={ON_DARK} />
            </Pressable>
          </View>
        </View>
      </View>
      <Modal
        visible={!!pinAt}
        transparent
        animationType="slide"
        onRequestClose={() => setPinAt(null)}>
        <Pressable
          style={styles.pickerBackdrop}
          onPress={() => setPinAt(null)}
          accessibilityRole="button"
          accessibilityLabel="Cancel pinning"
        />
        <View style={[styles.picker, { paddingBottom: insets.bottom + Spacing.three }]}>
          <View style={styles.pickerHeader}>
            <ThemedText type="label" accessibilityRole="header" style={styles.onDark}>
              Pin a prop
            </ThemedText>
            <Pressable
              onPress={() => setPinAt(null)}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Cancel"
              style={styles.pickerClose}>
              <Icon name="close" size={14} color={ON_DARK} />
            </Pressable>
          </View>
          {props.length ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={styles.pickerRow}
              contentContainerStyle={styles.pickerItems}>
              {props.map((uri, i) => (
                <Pressable
                  key={uri}
                  onPress={() => {
                    if (pinAt) setPins((current) => [...current, { id: makeId(), uri, ...pinAt }]);
                    setPinAt(null);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={`Pin prop ${i + 1}`}
                  style={({ pressed }) => [styles.pickerItem, pressed && styles.pressed]}>
                  <Image source={{ uri }} style={StyleSheet.absoluteFill} contentFit="contain" />
                </Pressable>
              ))}
            </ScrollView>
          ) : (
            <View style={styles.pickerEmpty}>
              <ThemedText type="caption" style={styles.pickerMuted}>
                You have no props yet. Add or describe one in Artwork, then pin it here.
              </ThemedText>
              <Pill
                secondary
                grow={false}
                icon="artwork"
                onPress={() => {
                  setPinAt(null);
                  router.navigate('/create');
                }}>
                Go to Artwork
              </Pill>
            </View>
          )}
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#000000',
  },
  gridFrame: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  permission: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.four,
    paddingBottom: 320,
  },
  shade: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: '45%',
  },
  overlay: {
    flex: 1,
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
    paddingHorizontal: Gutter,
  },
  top: {
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  arToggle: {
    position: 'absolute',
    left: 0,
    top: 0,
  },
  fxToggle: {
    position: 'absolute',
    left: 48 + Spacing.two,
    top: 0,
  },
  torch: {
    position: 'absolute',
    right: 0,
    top: 0,
  },
  timer: {
    minWidth: 79,
    height: 29,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: Spacing.two,
    paddingHorizontal: Spacing.three,
    borderRadius: 14.5,
    backgroundColor: CHIP,
  },
  timerRecording: {
    backgroundColor: Colors.record,
  },
  onDark: {
    color: ON_DARK,
  },
  frame: {
    flex: 1,
    marginHorizontal: Spacing.four,
    marginVertical: Spacing.five,
  },
  controls: {
    alignItems: 'center',
    gap: Spacing.three,
  },
  status: {
    color: ON_DARK,
    textAlign: 'center',
  },
  zooms: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    padding: 5,
    borderRadius: 999,
    backgroundColor: '#1A1A1A',
  },
  zoom: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: RAISED,
  },
  zoomSelected: {},
  zoomText: {
    color: ON_DARK,
    fontSize: 14,
    fontWeight: 600,
  },
  accent: {
    color: ACCENT,
  },
  pin: {
    position: 'absolute',
    width: PIN_SIZE,
    height: PIN_SIZE,
  },
  pinRemove: {
    position: 'absolute',
    top: -6,
    right: -6,
    width: 20,
    height: 20,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0, 0, 0, 0.6)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.6)',
  },
  pinTarget: {
    position: 'absolute',
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: ACCENT,
  },
  pickerBackdrop: {
    flex: 1,
  },
  picker: {
    gap: Spacing.three - 4,
    paddingTop: Spacing.three,
    paddingHorizontal: Gutter,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    backgroundColor: '#1C1C1E',
  },
  pickerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  pickerClose: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
  },
  pickerRow: {
    flexGrow: 0,
  },
  pickerItems: {
    gap: Spacing.two,
  },
  pickerItem: {
    width: 76,
    height: 76,
    borderRadius: 14,
    overflow: 'hidden',
    backgroundColor: '#2C2C2E',
  },
  pickerEmpty: {
    alignItems: 'flex-start',
    gap: Spacing.three - 4,
  },
  pickerMuted: {
    color: '#8E8E93',
  },
  viewfinder: {
    ...StyleSheet.absoluteFill,
  },
  bar: {
    alignSelf: 'stretch',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.five,
  },
  round: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: RAISED,
  },
  roundSpacer: {
    width: 48,
    height: 48,
  },
  roundOn: {
    backgroundColor: ACCENT,
  },
  shutter: {
    width: 77,
    height: 77,
    borderRadius: 38.5,
    borderWidth: 4,
    borderColor: 'rgba(255, 255, 255, 0.55)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  shutterCore: {
    width: 61,
    height: 61,
    borderRadius: 30.5,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  orb: {
    width: 67,
    height: 66,
  },
  orbRecording: {
    width: 71,
    height: 69,
    mixBlendMode: 'color-dodge',
  },
  disabled: {
    opacity: 0.4,
  },
  pressed: {
    opacity: 0.7,
  },
});
