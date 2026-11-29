import * as Haptics from 'expo-haptics';
import { useCallback, useMemo, useRef, useState } from 'react';
import { type NativeScrollEvent, type NativeSyntheticEvent, Pressable, StyleSheet, View } from 'react-native';
import Animated, {
  Extrapolation,
  interpolate,
  type SharedValue,
  useAnimatedRef,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { Text } from '@/components/ui';
import { radius, space, useTheme } from '@/theme';

const ITEM = 56;
const NONE = '';

export interface SizeRulerProps {
  label: string;
  /** Shown instead of a value while nothing is picked. */
  emptyLabel: string;
  options: readonly string[];
  value: string | undefined;
  onChange: (value: string | undefined) => void;
  testID: string;
}

/** Ruler entries: "no size" first, then the options; an unknown saved value is kept as an option. */
export function rulerItems(options: readonly string[], value: string | undefined): string[] {
  const items = [NONE, ...options];
  if (value && !options.includes(value)) items.splice(1, 0, value);
  return items;
}

/**
 * Horizontal snap ruler for a size: drag or flick, the value under the centre marker wins, with a
 * haptic tick per step. Screen readers get one adjustable element (swipe up/down to change).
 */
export function SizeRuler({ label, emptyLabel, options, value, onChange, testID }: SizeRulerProps) {
  const { colors, reduceMotion } = useTheme();
  const items = useMemo(() => rulerItems(options, value), [options, value]);
  const selected = Math.max(0, items.indexOf(value ?? NONE));
  const [width, setWidth] = useState(0);
  const [live, setLive] = useState(selected);
  const scrollRef = useAnimatedRef<Animated.ScrollView>();
  const x = useSharedValue(selected * ITEM);
  const lastIndex = useSharedValue(selected);
  const placed = useRef(false);

  const tick = useCallback((i: number) => {
    setLive(i);
    Haptics.selectionAsync().catch(() => {});
  }, []);

  const onScroll = useAnimatedScrollHandler({
    onScroll: (e) => {
      x.value = e.contentOffset.x;
      const i = Math.round(e.contentOffset.x / ITEM);
      if (i !== lastIndex.value && i >= 0 && i < items.length) {
        lastIndex.value = i;
        scheduleOnRN(tick, i);
      }
    },
  });

  const select = (i: number, scroll: boolean) => {
    const clamped = Math.max(0, Math.min(items.length - 1, i));
    setLive(clamped);
    if (scroll) scrollRef.current?.scrollTo({ x: clamped * ITEM, animated: !reduceMotion });
    const v = items[clamped] || undefined;
    if (v !== value) onChange(v);
  };

  const commit = (e: NativeSyntheticEvent<NativeScrollEvent>) => select(Math.round(e.nativeEvent.contentOffset.x / ITEM), false);

  const shown = items[live] ?? NONE;

  return (
    <View
      style={styles.wrap}
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={label}
      accessibilityValue={{ text: shown || emptyLabel }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={(e) => select(live + (e.nativeEvent.actionName === 'increment' ? 1 : -1), true)}
      testID={testID}
    >
      <View style={styles.header}>
        <Text variant="subheading">{label}</Text>
        <Text variant={shown ? 'heading' : 'small'} tone={shown ? 'default' : 'subtle'} testID={`${testID}-value`}>
          {shown || emptyLabel}
        </Text>
      </View>
      <View
        style={[styles.band, { backgroundColor: colors.surfaceAlt }]}
        onLayout={(e) => {
          const w = e.nativeEvent.layout.width;
          setWidth(w);
          if (!placed.current) {
            placed.current = true;
            requestAnimationFrame(() => scrollRef.current?.scrollTo({ x: selected * ITEM, animated: false }));
          }
        }}
      >
        <View pointerEvents="none" style={[styles.marker, { backgroundColor: colors.ink, left: width / 2 - 1 }]} />
        <Animated.ScrollView
          ref={scrollRef}
          horizontal
          showsHorizontalScrollIndicator={false}
          snapToInterval={ITEM}
          decelerationRate="fast"
          disableIntervalMomentum={false}
          contentOffset={{ x: selected * ITEM, y: 0 }}
          contentContainerStyle={{ paddingHorizontal: Math.max(0, (width - ITEM) / 2) }}
          onScroll={onScroll}
          scrollEventThrottle={16}
          onMomentumScrollEnd={commit}
          onScrollEndDrag={(e) => {
            if (Math.abs(e.nativeEvent.velocity?.x ?? 0) < 0.05) commit(e);
          }}
          importantForAccessibility="no-hide-descendants"
          accessibilityElementsHidden
        >
          {items.map((item, i) => (
            <RulerItem key={`${item}-${i}`} label={item || '–'} index={i} x={x} onPress={() => select(i, true)} testID={`${testID}-${item || 'none'}`} />
          ))}
        </Animated.ScrollView>
      </View>
    </View>
  );
}

function RulerItem({ label, index, x, onPress, testID }: { label: string; index: number; x: SharedValue<number>; onPress: () => void; testID: string }) {
  const { colors } = useTheme();
  const style = useAnimatedStyle(() => {
    const d = Math.abs(x.value - index * ITEM) / ITEM;
    return {
      opacity: interpolate(d, [0, 3], [1, 0.25], Extrapolation.CLAMP),
      transform: [{ scale: interpolate(d, [0, 1], [1.3, 1], Extrapolation.CLAMP) }],
    };
  });
  return (
    <Pressable onPress={onPress} style={styles.item} testID={testID}>
      <Animated.View style={[styles.itemInner, style]}>
        <Text variant="bodyStrong" numberOfLines={1}>
          {label}
        </Text>
      </Animated.View>
      <View style={styles.ticks}>
        <View style={[styles.tickMinor, { backgroundColor: colors.lineStrong }]} />
        <View style={[styles.tick, { backgroundColor: colors.inkSubtle }]} />
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: space.sm },
  header: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' },
  band: { height: 76, borderRadius: radius.lg, overflow: 'hidden', justifyContent: 'center' },
  marker: { position: 'absolute', bottom: 0, width: 2, height: 22, borderRadius: 1, zIndex: 1 },
  item: { width: ITEM, height: 76, alignItems: 'center', justifyContent: 'center', gap: space.sm },
  itemInner: { height: 26, justifyContent: 'center' },
  ticks: { width: ITEM, height: 14 },
  tick: { position: 'absolute', bottom: 0, left: ITEM / 2 - 0.75, width: 1.5, height: 14, borderRadius: 1 },
  tickMinor: { position: 'absolute', bottom: 0, left: 0, width: 1, height: 7, borderRadius: 1 },
});
