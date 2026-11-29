import * as Haptics from 'expo-haptics';
import { useCallback, useEffect, useState } from 'react';
import { type GestureResponderEvent, Pressable, StyleSheet, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, { type SharedValue, useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { elevation, motion, radius, useTheme } from '@/theme';

const THUMB = 30;

export type SliderValue = number | [number, number];

export interface StepSliderProps<V extends SliderValue> {
  /** Number of stops (indexes 0…count-1). */
  count: number;
  /** One index, or a [low, high] range (two thumbs, low < high). */
  value: V;
  onChange: (value: V) => void;
  /** Called while dragging (e.g. to update a label). */
  onLive?: (value: V) => void;
  /** Text read by screen readers for an index. */
  format: (index: number) => string;
  accessibilityLabel: string | [string, string];
  testID?: string;
}

function clampIndex(i: number, count: number) {
  return Math.max(0, Math.min(count - 1, Math.round(i)));
}

/** Clamps a range so low < high and both are valid stops. */
export function clampRange([lo, hi]: [number, number], count: number): [number, number] {
  const h = Math.max(1, clampIndex(hi, count));
  const l = Math.min(h - 1, clampIndex(lo, count));
  return [Math.max(0, l), h];
}

/**
 * Discrete slider with one or two thumbs (Reanimated + gesture handler, the thumb follows the finger
 * on the UI thread and snaps to the nearest stop with a spring and a haptic tick). Tapping the
 * track moves the nearest thumb. Each thumb is an adjustable element for screen readers.
 */
export function StepSlider<V extends SliderValue>({ count, value, onChange, onLive, format, accessibilityLabel, testID }: StepSliderProps<V>) {
  const { colors } = useTheme();
  const range = Array.isArray(value);
  const [lo, hi] = range ? clampRange(value as [number, number], count) : [0, clampIndex(value as number, count)];
  const [width, setWidth] = useState(0);
  const step = width > 0 ? width / (count - 1) : 0;
  const loX = useSharedValue(lo * step);
  const hiX = useSharedValue(hi * step);

  useEffect(() => {
    loX.value = withSpring(lo * step, motion.spring);
    hiX.value = withSpring(hi * step, motion.spring);
  }, [lo, hi, step, loX, hiX]);

  const emit = useCallback(
    (l: number, h: number, final: boolean) => {
      const next = (range ? [l, h] : h) as V;
      if (final) onChange(next);
      else onLive?.(next);
    },
    [range, onChange, onLive],
  );

  const live = useCallback(
    (l: number, h: number) => {
      Haptics.selectionAsync().catch(() => {});
      emit(l, h, false);
    },
    [emit],
  );

  const commit = useCallback((l: number, h: number) => emit(l, h, true), [emit]);

  const tapTrack = (e: GestureResponderEvent) => {
    if (!step) return;
    const i = clampIndex((e.nativeEvent.locationX - THUMB / 2) / step, count);
    if (!range) return commit(0, i);
    const next = Math.abs(i - lo) <= Math.abs(i - hi) ? clampRange([i, hi], count) : clampRange([lo, i], count);
    Haptics.selectionAsync().catch(() => {});
    commit(next[0], next[1]);
  };

  const fillStyle = useAnimatedStyle(() => ({ left: range ? loX.value : 0, width: Math.max(0, hiX.value - (range ? loX.value : 0)) }));
  const labels = Array.isArray(accessibilityLabel) ? accessibilityLabel : [accessibilityLabel, accessibilityLabel];

  return (
    <View style={styles.wrap} testID={testID}>
      <Pressable onPress={tapTrack} style={styles.hit} onLayout={(e) => setWidth(e.nativeEvent.layout.width - THUMB)} accessible={false}>
        <View style={[styles.track, { backgroundColor: colors.line }]}>
          <Animated.View style={[styles.fill, { backgroundColor: colors.ink }, fillStyle]} />
        </View>
        {Array.from({ length: count }, (_, i) => (
          <View key={i} style={[styles.dot, { left: THUMB / 2 + i * step - 2, backgroundColor: (range ? i >= lo && i <= hi : i <= hi) ? colors.ink : colors.lineStrong }]} />
        ))}
      </Pressable>
      {range ? (
        <Thumb
          x={loX}
          other={hiX}
          side="low"
          step={step}
          count={count}
          index={lo}
          bounds={[0, hi - 1]}
          onLive={(i) => live(i, hi)}
          onCommit={(i) => commit(i, hi)}
          label={labels[0]}
          valueText={format(lo)}
          testID={testID ? `${testID}-low` : undefined}
        />
      ) : null}
      <Thumb
        x={hiX}
        other={range ? loX : null}
        side="high"
        step={step}
        count={count}
        index={hi}
        bounds={[range ? lo + 1 : 0, count - 1]}
        onLive={(i) => live(lo, i)}
        onCommit={(i) => commit(lo, i)}
        label={labels[1]}
        valueText={format(hi)}
        testID={testID ? `${testID}-${range ? 'high' : 'thumb'}` : undefined}
      />
    </View>
  );
}

interface ThumbProps {
  x: SharedValue<number>;
  other: SharedValue<number> | null;
  side: 'low' | 'high';
  step: number;
  count: number;
  index: number;
  /** Allowed indexes [min, max] for keyboard/screen-reader steps. */
  bounds: [number, number];
  onLive: (i: number) => void;
  onCommit: (i: number) => void;
  label: string;
  valueText: string;
  testID?: string;
}

function Thumb({ x, other, side, step, count, index, bounds, onLive, onCommit, label, valueText, testID }: ThumbProps) {
  const { colors } = useTheme();
  const start = useSharedValue(0);
  const current = useSharedValue(index);
  const startIndex = useSharedValue(index);
  const pressed = useSharedValue(0);
  const max = (count - 1) * step;

  useEffect(() => {
    current.value = index;
  }, [index, current]);

  const pan = usePanGesture({
    hitSlop: 14,
    activeOffsetX: [-3, 3],
    failOffsetY: [-14, 14],
    onBegin: () => {
      'worklet';
      start.value = x.value;
      startIndex.value = current.value;
      pressed.value = withSpring(1, motion.spring);
    },
    onUpdate: (e) => {
      'worklet';
      if (step <= 0) return;
      let pos = Math.max(0, Math.min(max, start.value + e.translationX));
      if (other) pos = side === 'low' ? Math.min(pos, other.value - step) : Math.max(pos, other.value + step);
      x.value = pos;
      const i = Math.round(pos / step);
      if (i !== current.value) {
        current.value = i;
        scheduleOnRN(onLive, i);
      }
    },
    onFinalize: () => {
      'worklet';
      pressed.value = withSpring(0, motion.spring);
      if (step <= 0) return;
      x.value = withSpring(current.value * step, motion.spring);
      if (current.value !== startIndex.value) scheduleOnRN(onCommit, current.value);
    },
  });

  const style = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }, { scale: 1 + pressed.value * 0.12 }] }));

  return (
    <GestureDetector gesture={pan}>
      <Animated.View
        style={[styles.thumb, elevation.card, { backgroundColor: colors.surface, borderColor: colors.ink }, style]}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={label}
        accessibilityValue={{ text: valueText }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={(e) => {
          const i = Math.max(bounds[0], Math.min(bounds[1], index + (e.nativeEvent.actionName === 'increment' ? 1 : -1)));
          if (i !== index) onCommit(i);
        }}
        testID={testID}
      />
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  wrap: { height: 48, justifyContent: 'center' },
  hit: { height: 48, justifyContent: 'center' },
  track: { marginHorizontal: THUMB / 2, height: 4, borderRadius: radius.pill, overflow: 'hidden' },
  fill: { position: 'absolute', top: 0, bottom: 0, borderRadius: radius.pill },
  dot: { position: 'absolute', top: 22, width: 4, height: 4, borderRadius: 2 },
  thumb: { position: 'absolute', left: 0, top: (48 - THUMB) / 2, width: THUMB, height: THUMB, borderRadius: THUMB / 2, borderWidth: 2 },
});
