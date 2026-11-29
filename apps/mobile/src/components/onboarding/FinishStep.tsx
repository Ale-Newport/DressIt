import type { StyleId } from '@dressit/shared';
import { Image } from 'expo-image';
import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withDelay, withSpring } from 'react-native-reanimated';

import { Icon, Text } from '@/components/ui';
import { motion, radius, space, useTheme } from '@/theme';

import { STYLE_IMAGES } from './styleImages';

const FALLBACK: StyleId[] = ['minimalista', 'casual', 'clasico'];
const FAN = [
  { rotate: -9, x: -78, y: 14 },
  { rotate: 0, x: 0, y: 0 },
  { rotate: 9, x: 78, y: 14 },
];

export interface FinishStepProps {
  title: string;
  body: string;
  styles: StyleId[];
  summary: string[];
  later: string;
}

/** Finish screen: the chosen styles fan out like cards, a check pops in, and a summary of the answers. */
export function FinishStep({ title, body, styles: picked, summary, later }: FinishStepProps) {
  const { colors } = useTheme();
  const cards = (picked.length ? picked : FALLBACK).slice(0, 3);
  while (cards.length < 3) cards.push(FALLBACK.find((s) => !cards.includes(s)) ?? 'casual');

  return (
    <View style={s.wrap} testID="onboarding-done">
      <View style={s.fan} accessible={false} importantForAccessibility="no-hide-descendants">
        {cards.map((id, i) => (
          <FanCard key={`${id}-${i}`} id={id} i={i} />
        ))}
        <CheckBadge />
      </View>
      <View style={{ gap: space.sm }}>
        <Text variant="display" testID="onboarding-step-done">
          {title}
        </Text>
        <Text variant="body" tone="muted">
          {body}
        </Text>
      </View>
      {summary.length ? (
        <View style={s.chips}>
          {summary.map((item) => (
            <View key={item} style={[s.chip, { backgroundColor: colors.glow }]}>
              <Icon name="check" size={13} color={colors.ink} />
              <Text variant="caption">{item}</Text>
            </View>
          ))}
        </View>
      ) : null}
      <Text variant="small" tone="subtle">
        {later}
      </Text>
    </View>
  );
}

function FanCard({ id, i }: { id: StyleId; i: number }) {
  const { colors, reduceMotion } = useTheme();
  const t = useSharedValue(reduceMotion ? 1 : 0);
  useEffect(() => {
    if (!reduceMotion) t.value = withDelay(80 + i * 90, withSpring(1, motion.springSoft));
  }, [i, reduceMotion, t]);
  const f = FAN[i]!;
  const style = useAnimatedStyle(() => ({
    opacity: Math.min(1, t.value * 1.5),
    transform: [{ translateX: f.x * t.value }, { translateY: f.y * t.value + (1 - t.value) * 40 }, { rotate: `${f.rotate * t.value}deg` }, { scale: 0.85 + 0.15 * t.value }],
  }));
  return (
    <Animated.View style={[s.card, { backgroundColor: colors.photo, zIndex: i === 1 ? 2 : 1, borderColor: colors.background }, style]}>
      <Image source={STYLE_IMAGES[id]} style={StyleSheet.absoluteFill} contentFit="cover" accessible={false} />
    </Animated.View>
  );
}

function CheckBadge() {
  const { colors, reduceMotion } = useTheme();
  const t = useSharedValue(reduceMotion ? 1 : 0);
  useEffect(() => {
    if (!reduceMotion) t.value = withDelay(420, withSpring(1, motion.spring));
  }, [reduceMotion, t]);
  const style = useAnimatedStyle(() => ({ opacity: t.value, transform: [{ scale: 0.4 + 0.6 * t.value }] }));
  return (
    <Animated.View style={[s.check, { backgroundColor: colors.ink, borderColor: colors.background }, style]}>
      <Icon name="check" size={26} color={colors.inkInverse} />
    </Animated.View>
  );
}

const s = StyleSheet.create({
  wrap: { gap: space.xl, paddingTop: space.lg },
  fan: { height: 230, alignItems: 'center', justifyContent: 'center' },
  card: { position: 'absolute', width: 132, height: 165, borderRadius: radius.lg, overflow: 'hidden', borderWidth: 3 },
  check: { position: 'absolute', bottom: -6, width: 56, height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center', borderWidth: 4, zIndex: 3 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  chip: { flexDirection: 'row', alignItems: 'center', gap: space.xs, paddingHorizontal: space.md, paddingVertical: space.xs + 2, borderRadius: radius.pill },
});
