import * as Haptics from 'expo-haptics';
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, View, type ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';

import { Text } from '@/components/ui';
import { motion, radius, useTheme } from '@/theme';

export interface ScaleOption<T extends string> {
  id: T;
  label: string;
}

export interface StepScaleProps<T extends string> {
  options: ReadonlyArray<ScaleOption<T>>;
  value: T | null | undefined;
  onChange: (value: T) => void;
  accessibilityLabel: string;
  /** testIDs: `${prefix}-${id}`. */
  testIDPrefix?: string;
  size?: 'md' | 'sm';
  style?: ViewStyle;
}

/**
 * Segmented scale with a sliding ink thumb (spring). Used for ordered choices: fit (ajustado →
 * oversize), importance levels, colour modes. Nothing is highlighted until the user picks.
 */
export function StepScale<T extends string>({ options, value, onChange, accessibilityLabel, testIDPrefix, size = 'md', style }: StepScaleProps<T>) {
  const { colors, reduceMotion } = useTheme();
  const [width, setWidth] = useState(0);
  const index = value == null ? -1 : options.findIndex((o) => o.id === value);
  const segment = width / Math.max(1, options.length);
  const x = useSharedValue(Math.max(0, index) * segment);
  const shown = useSharedValue(index >= 0 ? 1 : 0);
  const placed = useRef(false);

  useEffect(() => {
    if (!width) return;
    const target = Math.max(0, index) * segment;
    // First placement jumps; later changes slide.
    x.value = reduceMotion || !placed.current ? target : withSpring(target, motion.spring);
    shown.value = reduceMotion ? (index >= 0 ? 1 : 0) : withSpring(index >= 0 ? 1 : 0, motion.spring);
    placed.current = true;
  }, [index, segment, width, reduceMotion, x, shown]);

  const thumb = useAnimatedStyle(() => ({ width: segment, opacity: shown.value, transform: [{ translateX: x.value }, { scale: 0.9 + 0.1 * shown.value }] }));
  const height = size === 'sm' ? 38 : 46;

  return (
    <View
      style={[styles.track, { height, backgroundColor: colors.surfaceAlt }, style]}
      onLayout={(e) => setWidth(e.nativeEvent.layout.width - 8)}
      accessibilityRole="radiogroup"
      accessibilityLabel={accessibilityLabel}
    >
      <Animated.View style={[styles.thumb, { backgroundColor: colors.ink, height: height - 8 }, thumb]} />
      {options.map((o, i) => {
        const selected = i === index;
        return (
          <Pressable
            key={o.id}
            style={styles.segment}
            onPress={() => {
              if (!selected) Haptics.selectionAsync().catch(() => {});
              onChange(o.id);
            }}
            accessibilityRole="radio"
            accessibilityLabel={o.label}
            accessibilityState={{ checked: selected }}
            hitSlop={4}
            testID={testIDPrefix ? `${testIDPrefix}-${o.id}` : undefined}
          >
            <Text variant={size === 'sm' ? 'caption' : 'smallStrong'} color={selected ? colors.inkInverse : colors.inkMuted} numberOfLines={1} align="center">
              {o.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  track: { flexDirection: 'row', borderRadius: radius.pill, padding: 4, alignItems: 'center' },
  thumb: { position: 'absolute', left: 4, top: 4, borderRadius: radius.pill },
  segment: { flex: 1, height: '100%', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 },
});
