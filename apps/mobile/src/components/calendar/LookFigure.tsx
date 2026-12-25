import type { CalendarLookDto, GarmentDto } from '@dressit/shared';
import { Image } from 'expo-image';
import { memo, useEffect } from 'react';
import { StyleSheet, View, type ViewStyle } from 'react-native';
import Animated, { cancelAnimation, Easing, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';

import { GarmentSilhouette } from '@/components/ui/GarmentSilhouette';
import { radius, useTheme } from '@/theme';

import { type DayState, dollHeights, dollPieces } from './model';

/** Width ÷ height of a figure: a standing person (the server frames every look of a base the same way). */
export const FIGURE_ASPECT = 0.42;

export interface LookFigureProps {
  look: CalendarLookDto | null;
  /** Garments logged on their own (no look). */
  garments?: GarmentDto[];
  state: DayState;
  /** `thumb`: the ~360 px image (cells, rows); `full`: the large one (day detail). */
  variant?: 'thumb' | 'full';
  style?: ViewStyle;
  testID?: string;
}

/**
 * A day's look: the user's avatar wearing it, cut out on the page's white. Until that image exists (no
 * avatar, being prepared, not possible), a compact paper doll of the garment cut-outs, with a soft
 * shimmer while it is being prepared. Planned looks are faded; worn ones solid.
 */
export const LookFigure = memo(function LookFigure({ look, garments, state, variant = 'thumb', style, testID }: LookFigureProps) {
  const { colors } = useTheme();
  const image = look?.render.image ?? null;
  const pending = look?.render.status === 'pending';
  const faded = state === 'planned' ? 0.5 : state === 'missed' ? 0.32 : 1;
  const pieces = image ? [] : look ? dollPieces(look.outfit) : (garments ?? []).slice(0, 3).map((g) => ({ slot: g.category === 'footwear' ? 'footwear' : g.category === 'bottom' ? 'bottom' : 'base', garment: g }));
  return (
    <View style={[styles.box, style]} testID={testID} pointerEvents="none">
      <View style={[StyleSheet.absoluteFill, { opacity: faded }]}>
        {image ? (
          <Image
            source={{ uri: variant === 'full' ? image.url : image.thumbUrl || image.url, cacheKey: `look-${image.id}-${variant}` }}
            style={[StyleSheet.absoluteFill, !image.isCutout && { borderRadius: radius.md, backgroundColor: colors.photo }]}
            contentFit={image.isCutout ? 'contain' : 'cover'}
            contentPosition="bottom"
            cachePolicy="memory-disk"
            recyclingKey={look?.outfitId}
            transition={160}
            accessible={false}
            testID={testID ? `${testID}-image` : undefined}
          />
        ) : pieces.length ? (
          <Doll pieces={pieces} testID={testID ? `${testID}-doll` : undefined} />
        ) : null}
      </View>
      {pending ? <Shimmer testID={testID ? `${testID}-pending` : undefined} /> : null}
    </View>
  );
});

/** The garment cut-outs stacked like a body: upper, lower, shoes. */
function Doll({ pieces, testID }: { pieces: Array<{ slot: string; garment: GarmentDto }>; testID?: string }) {
  const heights = dollHeights(pieces.map((p) => p.slot));
  return (
    <View style={styles.doll} testID={testID}>
      {pieces.map((p, i) => {
        const img = p.garment.image;
        return (
          <View key={`${p.slot}-${p.garment.id}`} style={{ height: `${Math.round(heights[i]! * 100)}%`, width: p.slot === 'footwear' ? '70%' : '100%' }}>
            {img ? (
              <Image
                source={{ uri: img.thumbUrl || img.url, cacheKey: `img-${img.id}-thumb` }}
                style={StyleSheet.absoluteFill}
                contentFit="contain"
                cachePolicy="memory-disk"
                recyclingKey={p.garment.id}
                accessible={false}
              />
            ) : (
              <GarmentSilhouette category={p.garment.category} subcategory={p.garment.subcategory} color={p.garment.colors[0]?.hex ?? null} />
            )}
          </View>
        );
      })}
    </View>
  );
}

/** A soft pulse of the page colour over the figure while its image is being prepared (still with Reduce Motion). */
function Shimmer({ testID }: { testID?: string }) {
  const { colors, reduceMotion } = useTheme();
  const pulse = useSharedValue(0);
  useEffect(() => {
    if (reduceMotion) return;
    pulse.value = withRepeat(withTiming(1, { duration: 1100, easing: Easing.inOut(Easing.quad) }), -1, true);
    return () => cancelAnimation(pulse);
  }, [pulse, reduceMotion]);
  const animated = useAnimatedStyle(() => ({ opacity: reduceMotion ? 0.35 : 0.15 + pulse.value * 0.45 }));
  return <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: colors.background }, animated]} testID={testID} />;
}

const styles = StyleSheet.create({
  box: { width: '100%', aspectRatio: FIGURE_ASPECT, overflow: 'hidden' },
  doll: { flex: 1, alignItems: 'center', justifyContent: 'flex-end', paddingVertical: '6%' },
});
