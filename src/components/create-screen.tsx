import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useIsFocused } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { sampleArtwork } from '@/avatar/sample-artwork';
import { DescribeSheet } from '@/components/describe-sheet';
import { RecordStage } from '@/components/record-stage';
import { Icon } from '@/components/icon';
import { SplatView } from '@/components/splat-view';
import { ThemedText } from '@/components/themed-text';
import { BOX, INK, LINE, PAPER, WirePill } from '@/components/wire';
import { Colors, Gutter, MaxContentWidth, Spacing, TabBarSpace } from '@/constants/theme';
import { makeSplat } from '@/props/make-splat';
import { forgetArt, saveArt } from '@/fx/saved-art';
import { useStudio } from '@/state/studio';

// Saves the picture where Live FX keeps its art, then opens Live FX holding (prop) or wearing
// (art) it. The saved file:// path is passed, not the picture: generated ones are megabytes.
async function openInLiveFx(uri: string, as: 'prop' | 'art') {
  const saved = await saveArt(uri, as === 'prop' ? 'fx-props' : 'fx-art');
  router.push({ pathname: '/fx', params: { [as]: saved } });
}

const MAX_ART = 4;
const MIN_ART = 3;

const CARD_W = 100;
const CARD_H = 124;
// Same soft porcelain card as the Storyboard panels.
const SOFT_CARD = '#1C1C1E';
const SOFT_FRAME = '#2C2C2E';
const MUTED = '#8E8E93';

// Where each added artwork floats around the figure, like tags on a model.
const CHIP_SPOTS = [
  { left: '10%', top: '20%' },
  { right: '10%', top: '44%' },
  { left: '12%', top: '66%' },
  { right: '12%', top: '14%' },
] as const;

type Section = 'character' | 'props' | 'set';

const LIBRARY = {
  props: {
    noun: 'prop',
    empty: 'Add drawings of objects your character can hold or use.',
  },
  set: {
    noun: 'set',
    empty: 'Add a backdrop for your character to perform in.',
  },
} as const;

// Opens the sheet where you type or dictate something for FLUX to draw.
function DescribeCard({ onPress }: { onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel="Describe one to make it"
      style={({ pressed }) => [styles.card, styles.cardNext, pressed && styles.pressed]}>
      <View style={[styles.cardFrame, styles.cardDashed]}>
        <View style={styles.cardPlus}>
          <Icon name="sparkles" size={18} color={INK} />
        </View>
        <ThemedText type="caption" style={styles.muted}>
          Describe
        </ThemedText>
      </View>
    </Pressable>
  );
}

// Props and sets: a large preview of the chosen drawing over a row of soft cards.
function Library({
  kind,
  items,
  setItems,
}: {
  kind: keyof typeof LIBRARY;
  items: string[];
  setItems: (update: (current: string[]) => string[]) => void;
}) {
  const { splats, addSplat, removeSplat } = useStudio();
  const [selected, setSelected] = useState(0);
  const [describing, setDescribing] = useState(false);
  // Props being turned into 3D splats, and the last thing that went wrong doing it.
  const [making, setMaking] = useState<string[]>([]);
  const [failed, setFailed] = useState<{ uri: string; message: string } | null>(null);
  const [flat, setFlat] = useState(false);
  const copy = LIBRARY[kind];
  const index = Math.min(selected, items.length - 1);
  const current = items[index];
  const splat = kind === 'props' && current ? splats[current] : undefined;
  const busy = !!current && making.includes(current);
  const problem = failed && failed.uri === current ? failed.message : '';

  async function makeThreeD(uri: string) {
    setFailed(null);
    setFlat(false);
    setMaking((list) => [...list, uri]);
    try {
      addSplat(uri, await makeSplat(uri));
    } catch (error) {
      setFailed({
        uri,
        message: error instanceof Error ? error.message : 'The 3D prop could not be made.',
      });
    } finally {
      setMaking((list) => list.filter((u) => u !== uri));
    }
  }

  async function add() {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsMultipleSelection: true,
      quality: 0.8,
    });
    if (result.canceled) return;
    setSelected(items.length);
    setItems((existing) => [...existing, ...result.assets.map((asset) => asset.uri)]);
  }

  function remove(uri: string) {
    setItems((existing) => existing.filter((item) => item !== uri));
    removeSplat(uri);
    if (kind === 'props') void forgetArt(uri, 'fx-props').catch(() => {});
    setSelected((i) => Math.max(0, i - 1));
  }

  return (
    <>
      <View style={styles.stage}>
        {current ? (
          <View style={[styles.preview, kind === 'set' ? styles.previewSet : styles.previewProp]}>
            {splat && !flat ? (
              <SplatView
                uri={splat}
                style={StyleSheet.absoluteFill}
                accessibilityLabel={`${copy.noun} ${index + 1} in 3D`}
              />
            ) : (
              <Image
                source={{ uri: current }}
                style={StyleSheet.absoluteFill}
                contentFit={kind === 'set' ? 'cover' : 'contain'}
                accessibilityLabel={`${copy.noun} ${index + 1}`}
              />
            )}
          </View>
        ) : (
          <>
            <View
              style={[styles.dashed, kind === 'set' ? styles.emptySet : styles.emptyProp]}
              accessible
              accessibilityLabel={`No ${copy.noun}s yet`}
            />
            <ThemedText type="caption" style={[styles.hint, styles.center]}>
              {copy.empty}
            </ThemedText>
          </>
        )}
      </View>

      <View style={styles.pills}>
        <ThemedText type="caption" style={styles.count}>
          {items.length} {items.length === 1 ? copy.noun : `${copy.noun}s`}
        </ThemedText>
        <View style={styles.pillGroup}>
          {kind === 'props' && current ? (
            splat ? (
              <WirePill icon="cube" selected={!flat} onPress={() => setFlat((f) => !f)}>
                3D
              </WirePill>
            ) : (
              <WirePill icon="cube" disabled={busy} onPress={() => makeThreeD(current)}>
                {busy ? 'Making 3D…' : 'Make 3D'}
              </WirePill>
            )
          ) : null}
          {kind === 'props' && current ? (
            <WirePill icon="sparkles" onPress={() => void openInLiveFx(current, 'prop').catch(() => {})}>
              Use in Live FX
            </WirePill>
          ) : null}
          {current ? (
            <WirePill icon="close" onPress={() => remove(current)}>
              Remove
            </WirePill>
          ) : null}
        </View>
      </View>
      {busy || problem ? (
        <ThemedText
          type="caption"
          accessibilityLiveRegion="polite"
          style={[styles.splatNote, problem && !busy ? styles.splatProblem : null]}>
          {busy ? 'Building a 3D version. This takes about a minute.' : problem}
        </ThemedText>
      ) : null}

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.carousel}
        contentContainerStyle={styles.cards}>
        {items.map((uri, i) => (
          <Pressable
            key={uri}
            onPress={() => setSelected(i)}
            accessibilityRole="button"
            accessibilityLabel={`${copy.noun} ${i + 1}`}
            accessibilityState={{ selected: i === index }}
            style={[styles.card, i === index && styles.cardSelected]}>
            <View style={styles.cardFrame}>
              <Image source={{ uri }} style={StyleSheet.absoluteFill} contentFit="cover" />
            </View>
            <View style={styles.cardBadge}>
              <ThemedText type="caption" style={styles.cardBadgeText}>
                {i + 1}
              </ThemedText>
            </View>
          </Pressable>
        ))}
        <Pressable
          onPress={add}
          accessibilityRole="button"
          accessibilityLabel={`Add ${copy.noun}`}
          style={({ pressed }) => [styles.card, styles.cardNext, pressed && styles.pressed]}>
          <View style={[styles.cardFrame, styles.cardDashed]}>
            <View style={styles.cardPlus}>
              <Icon name="add" size={18} color={INK} />
            </View>
            <ThemedText type="caption" style={styles.muted}>
              Add
            </ThemedText>
          </View>
        </Pressable>
        <DescribeCard onPress={() => setDescribing(true)} />
      </ScrollView>

      <DescribeSheet
        kind={kind}
        visible={describing}
        onClose={() => setDescribing(false)}
        onCreated={(uri) => {
          setSelected(items.length);
          setItems((existing) => [...existing, uri]);
          // A described prop goes straight on to 3D.
          if (kind === 'props') makeThreeD(uri);
        }}
      />
    </>
  );
}

export default function CreateScreen() {
  const insets = useSafeAreaInsets();
  const { artworks, setArtworks, setOverrides, props, setProps, sets, setSets } = useStudio();
  // Only Character has a screen in this design; Props and Setting are kept for later.
  const [section] = useState<Section>('character');
  // Where the open camera area sits on screen, so the record button and hint can sit in it.
  const [finder, setFinder] = useState({ top: 0, bottom: 0 });
  const [screenHeight, setScreenHeight] = useState(0);
  const [describing, setDescribing] = useState(false);
  const isFocused = useIsFocused();
  const [status, setStatus] = useState('');

  async function addArtwork() {
    setStatus('');
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsMultipleSelection: true,
      selectionLimit: MAX_ART - artworks.length,
      quality: 0.8,
    });
    if (result.canceled) return;
    try {
      const added = await Promise.all(
        result.assets.map(async ({ uri }) => ({
          uri,
          sample: await sampleArtwork(uri),
        })),
      );
      setArtworks((current) => [...current, ...added].slice(0, MAX_ART));
      setOverrides(() => ({}));
    } catch {
      setStatus('One of those images could not be read. Try a JPEG or PNG.');
    }
  }

  async function addDescribedArtwork(uri: string) {
    try {
      const sample = await sampleArtwork(uri);
      setArtworks((current) => [...current, { uri, sample }].slice(0, MAX_ART));
      setOverrides(() => ({}));
    } catch {
      setStatus('That drawing could not be read. Try describing it again.');
    }
  }

  // Removed here and from Live FX (its saved copy).
  function removeArtwork(uri: string) {
    setArtworks((current) => current.filter((a) => a.uri !== uri));
    void forgetArt(uri).catch(() => {});
    setOverrides(() => ({}));
  }

  // A recorded or uploaded clip goes straight to Animate, which wraps the artwork round you.
  function animateClip(uri: string) {
    router.push({ pathname: '/animate', params: { clip: uri } });
  }

  const emptySlots = Math.max(0, MAX_ART - artworks.length - 1);

  const character = section === 'character';

  return (
    <View
      style={styles.root}
      onLayout={({ nativeEvent: { layout } }) => setScreenHeight(layout.height)}>
      {isFocused && <StatusBar style="light" />}
      {character && (
        <>
          <LinearGradient
            pointerEvents="none"
            colors={['#000000', '#222121']}
            style={styles.backdrop}
          />
          {/* On Character the camera fills the page; everything else floats on top of it. */}
          <RecordStage
            active={isFocused}
            ready={artworks.length > 0}
            art={artworks[0]?.uri}
            onRecorded={animateClip}
            onStatus={setStatus}
            fullBleed={{
              top: finder.top,
              bottom: Math.max(0, screenHeight - finder.bottom),
            }}
          />
          <LinearGradient
            pointerEvents="none"
            colors={['rgba(0, 0, 0, 0.6)', 'rgba(0, 0, 0, 0)']}
            style={[styles.fadeTop, { height: insets.top + 110 }]}
          />
          <LinearGradient
            pointerEvents="none"
            colors={['rgba(0, 0, 0, 0)', 'rgba(0, 0, 0, 0.78)']}
            style={styles.fadeBottom}
          />
        </>
      )}
      <View
        pointerEvents="box-none"
        style={[
          styles.page,
          {
            paddingTop: insets.top + Spacing.two,
            paddingBottom: TabBarSpace + insets.bottom,
          },
        ]}>
        <ThemedText accessibilityRole="header" style={styles.title}>
          Art
        </ThemedText>

        {section === 'props' ? (
          <Library kind="props" items={props} setItems={setProps} />
        ) : section === 'set' ? (
          <Library kind="set" items={sets} setItems={setSets} />
        ) : (
          <>
            {/* The open camera area between the title and the controls below it. */}
            <View
              style={styles.stage}
              pointerEvents="box-none"
              onLayout={({ nativeEvent: { layout } }) =>
                setFinder({ top: layout.y, bottom: layout.y + layout.height })
              }>
              {artworks.map((art, i) => (
                <Pressable
                  key={art.uri}
                  onPress={() => removeArtwork(art.uri)}
                  accessibilityRole="button"
                  accessibilityLabel={`Remove artwork ${i + 1}`}
                  hitSlop={6}
                  style={[styles.chip, CHIP_SPOTS[i % CHIP_SPOTS.length]]}>
                  <Image source={{ uri: art.uri }} style={styles.chipImage} contentFit="cover" />
                  <View style={styles.chipRemove}>
                    <Icon name="close" size={10} color={BOX} />
                  </View>
                </Pressable>
              ))}
            </View>

            {status ? (
              <ThemedText type="caption" style={styles.status} accessibilityLiveRegion="polite">
                {status}
              </ThemedText>
            ) : null}

            {artworks.length ? (
              <View style={styles.pillGroup}>
                <WirePill
                  icon="sparkles"
                  onPress={() =>
                    void openInLiveFx(artworks[artworks.length - 1].uri, 'art').catch(() =>
                      setStatus('That artwork could not be saved for Live FX.'),
                    )
                  }>
                  Live FX
                </WirePill>
              </View>
            ) : null}

            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={styles.carousel}
              contentContainerStyle={styles.cards}>
              {artworks.map((art, i) => (
                <View key={art.uri} style={styles.card}>
                  <View style={styles.cardFrame}>
                    <Image
                      source={{ uri: art.uri }}
                      style={StyleSheet.absoluteFill}
                      contentFit="cover"
                      accessibilityLabel={`Artwork ${i + 1}, in use`}
                    />
                  </View>
                  <View style={styles.cardBadge}>
                    <ThemedText type="caption" style={styles.cardBadgeText}>
                      {i + 1}
                    </ThemedText>
                  </View>
                  <Pressable
                    onPress={() => removeArtwork(art.uri)}
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityLabel={`Delete artwork ${i + 1}`}
                    style={styles.cardDelete}>
                    <Icon name="close" size={14} color="#FFFFFF" />
                  </Pressable>
                </View>
              ))}
              {artworks.length < MAX_ART && (
                <Pressable
                  onPress={addArtwork}
                  accessibilityRole="button"
                  accessibilityLabel="Add artwork"
                  style={({ pressed }) => [
                    styles.card,
                    styles.cardNext,
                    pressed && styles.pressed,
                  ]}>
                  <View style={[styles.cardFrame, styles.cardDashed]}>
                    <View style={styles.cardPlus}>
                      <Icon name="add" size={18} color={INK} />
                    </View>
                    <ThemedText type="caption" style={styles.muted}>
                      {artworks.length < MIN_ART ? `${MIN_ART - artworks.length} more` : 'Add'}
                    </ThemedText>
                  </View>
                </Pressable>
              )}
              {artworks.length < MAX_ART && <DescribeCard onPress={() => setDescribing(true)} />}
              {Array.from({ length: emptySlots }, (_, i) => (
                <View key={i} style={[styles.card, styles.cardNext]}>
                  <View style={[styles.cardFrame, styles.cardDashed]}>
                    <ThemedText type="caption" style={styles.muted}>
                      {artworks.length + i + 2}
                    </ThemedText>
                  </View>
                </View>
              ))}
            </ScrollView>

            <DescribeSheet
              kind="character"
              visible={describing}
              onClose={() => setDescribing(false)}
              onCreated={(uri, as) => {
                // "…give me it as a prop": goes to Props, shown there.
                if (as === 'props') {
                  setProps((existing) => [...existing, uri]);
                  setStatus('Added to your props.');
                  return;
                }
                return addDescribedArtwork(uri);
              }}
            />
          </>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  cardDelete: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0, 0, 0, 0.65)',
  },
  root: {
    flex: 1,
    backgroundColor: PAPER,
  },
  page: {
    flex: 1,
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
    gap: Spacing.three - 4,
  },
  // Same title bar as Storyboards: large title, left-aligned, 48 points tall.
  top: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: Gutter,
  },
  title: {
    alignSelf: 'center',
    fontSize: 24,
    lineHeight: 44,
    fontWeight: 500,
    color: INK,
  },
  backdrop: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    height: '61%',
  },
  fadeTop: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
  },
  fadeBottom: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: '48%',
  },
  stage: {
    flex: 1,
    paddingHorizontal: Gutter,
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.three,
  },
  hint: {
    color: INK,
    maxWidth: 260,
  },
  center: {
    textAlign: 'center',
  },
  muted: {
    color: MUTED,
  },
  preview: {
    width: '100%',
    maxWidth: 360,
    borderRadius: 20,
    overflow: 'hidden',
    backgroundColor: BOX,
    borderWidth: LINE,
    borderColor: INK,
  },
  previewProp: {
    aspectRatio: 1,
    maxHeight: '100%',
  },
  previewSet: {
    aspectRatio: 16 / 9,
  },
  emptyProp: {
    width: 120,
    height: 120,
    borderRadius: 20,
  },
  emptySet: {
    width: 240,
    height: 135,
    borderRadius: 20,
  },
  cardSelected: {
    borderColor: INK,
  },
  dashed: {
    borderWidth: LINE,
    borderColor: INK,
    borderStyle: 'dashed',
  },
  chip: {
    position: 'absolute',
    width: 44,
    height: 44,
  },
  chipImage: {
    width: 44,
    height: 44,
    borderRadius: 8,
    borderWidth: LINE,
    borderColor: INK,
    backgroundColor: BOX,
  },
  chipRemove: {
    position: 'absolute',
    top: -7,
    left: -7,
    width: 20,
    height: 20,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Colors.record,
    borderWidth: LINE,
    borderColor: BOX,
  },
  panel: {
    position: 'absolute',
    left: Gutter,
    right: Gutter,
    bottom: 0,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.three - 4,
    gap: Spacing.two,
    borderRadius: 16,
    backgroundColor: BOX,
    borderWidth: LINE,
    borderColor: INK,
  },
  status: {
    color: INK,
    paddingHorizontal: Gutter,
  },
  pillGroup: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    flexShrink: 1,
    gap: Spacing.two,
  },
  pills: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.two,
    paddingHorizontal: Gutter,
  },
  count: {
    color: INK,
    fontSize: 15,
    fontWeight: 500,
  },
  ink: {
    color: INK,
  },
  // Lifted off the tab bar so the slots sit just under the backdrop, as on the board.
  carousel: {
    flexGrow: 0,
    marginBottom: 80,
  },
  cards: {
    gap: 20,
    paddingHorizontal: 29,
    // Room for the cards' soft shadows, which the scroll view would otherwise clip.
    paddingVertical: Spacing.two,
  },
  card: {
    width: CARD_W,
    height: CARD_H,
    padding: 5,
    borderRadius: 20,
    backgroundColor: SOFT_CARD,
    borderWidth: 1.5,
    borderColor: 'rgba(255, 255, 255, 0.08)',
    boxShadow: '0px 8px 20px rgba(0, 0, 0, 0.4)',
  },
  cardNext: {
    backgroundColor: 'rgba(28, 28, 30, 0.6)',
    boxShadow: '0px 4px 12px rgba(30, 40, 60, 0.05)',
  },
  cardFrame: {
    flex: 1,
    borderRadius: 15,
    overflow: 'hidden',
    backgroundColor: SOFT_FRAME,
  },
  cardDashed: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.one,
    backgroundColor: 'transparent',
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: 'rgba(255, 255, 255, 0.24)',
  },
  cardPlus: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: SOFT_FRAME,
    boxShadow: '0px 4px 12px rgba(30, 40, 60, 0.10)',
  },
  cardBadge: {
    position: 'absolute',
    top: 10,
    left: 10,
    minWidth: 24,
    height: 24,
    borderRadius: 12,
    paddingHorizontal: 6,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: SOFT_FRAME,
    boxShadow: '0px 2px 8px rgba(30, 40, 60, 0.12)',
  },
  cardBadgeText: {
    color: INK,
    fontWeight: 600,
    fontVariant: ['tabular-nums'],
  },
  save: {
    marginHorizontal: Gutter,
    height: 52,
    borderRadius: 26,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: INK,
  },
  disabled: {
    opacity: 0.35,
  },
  splatNote: {
    color: MUTED,
    textAlign: 'center',
  },
  splatProblem: {
    color: '#FF6961',
  },
  pressed: {
    opacity: 0.6,
  },
});
