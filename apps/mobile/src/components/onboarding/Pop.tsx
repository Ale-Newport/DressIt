import * as Haptics from 'expo-haptics';
import { type ReactNode, useEffect, useRef } from 'react';
import { Pressable, type PressableProps, type ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSequence, withSpring, withTiming } from 'react-native-reanimated';

import { motion, useTheme } from '@/theme';

export interface PopPressableProps extends Omit<PressableProps, 'style' | 'children'> {
  children: ReactNode;
  /** Selection state; a change plays a small "pop". */
  selected?: boolean;
  style?: ViewStyle | ViewStyle[];
  /** Selection haptic on press (default true). */
  haptic?: boolean;
}

/** Pressable that shrinks under the finger and pops when its selection changes (spring, Reanimated). */
export function PopPressable({ children, selected, style, haptic = true, onPress, onPressIn, onPressOut, ...rest }: PopPressableProps) {
  const { reduceMotion } = useTheme();
  const scale = useSharedValue(1);
  const first = useRef(true);

  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (!reduceMotion) scale.value = withSequence(withTiming(selected ? 1.04 : 0.97, { duration: 90 }), withSpring(1, motion.spring));
  }, [selected, reduceMotion, scale]);

  const animated = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));

  return (
    <Pressable
      onPressIn={(e) => {
        if (!reduceMotion) scale.value = withSpring(0.95, motion.spring);
        onPressIn?.(e);
      }}
      onPressOut={(e) => {
        if (!reduceMotion) scale.value = withSpring(1, motion.spring);
        onPressOut?.(e);
      }}
      onPress={(e) => {
        if (haptic) Haptics.selectionAsync().catch(() => {});
        onPress?.(e);
      }}
      {...rest}
    >
      <Animated.View style={[style, animated]}>{children}</Animated.View>
    </Pressable>
  );
}
