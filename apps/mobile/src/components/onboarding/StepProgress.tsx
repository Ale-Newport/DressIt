import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { type SharedValue, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { motion, radius, useTheme } from '@/theme';

export interface StepProgressProps {
  /** Current step, 0-based. */
  index: number;
  total: number;
  label: string;
  testID?: string;
}

/** Story-style segmented progress: past segments full, the current one fills in with an eased slide. */
export function StepProgress({ index, total, label, testID }: StepProgressProps) {
  const { colors, reduceMotion } = useTheme();
  const progress = useSharedValue(index + 1);

  useEffect(() => {
    progress.value = reduceMotion ? index + 1 : withTiming(index + 1, { duration: motion.slow });
  }, [index, progress, reduceMotion]);

  return (
    <View
      style={styles.row}
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityValue={{ min: 1, max: total, now: Math.min(index + 1, total) }}
      testID={testID}
    >
      {Array.from({ length: total }, (_, i) => (
        <Segment key={i} i={i} progress={progress} track={colors.line} fill={colors.ink} />
      ))}
    </View>
  );
}

function Segment({ i, progress, track, fill }: { i: number; progress: SharedValue<number>; track: string; fill: string }) {
  const style = useAnimatedStyle(() => ({ width: `${Math.max(0, Math.min(1, progress.value - i)) * 100}%` }));
  return (
    <View style={[styles.segment, { backgroundColor: track }]}>
      <Animated.View style={[styles.fill, { backgroundColor: fill }, style]} />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flex: 1, flexDirection: 'row', gap: 4, alignItems: 'center' },
  segment: { flex: 1, height: 3, borderRadius: radius.pill, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: radius.pill },
});
