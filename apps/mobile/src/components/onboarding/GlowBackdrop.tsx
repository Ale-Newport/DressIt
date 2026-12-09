import { StyleSheet, View, type ViewStyle } from 'react-native';
import Svg, { Defs, LinearGradient, RadialGradient, Rect, Stop } from 'react-native-svg';

import { useTheme } from '@/theme';

export interface GlowBackdropProps {
  /** Fraction of the screen height the wash covers (default 0.6). */
  height?: number;
  /** 0–1, overall strength of the glow. */
  intensity?: number;
  style?: ViewStyle;
}

/**
 * Soft pale-sage wash behind welcome, auth and onboarding screens: a vertical fade from `glow` to
 * the page background plus a brighter radial bloom in the top-right corner. Pure SVG (no native
 * gradient dependency); decorative, hidden from screen readers.
 */
export function GlowBackdrop({ height = 0.6, intensity = 1, style }: GlowBackdropProps) {
  const { colors } = useTheme();
  return (
    <View pointerEvents="none" style={[styles.wrap, { height: `${height * 100}%` }, style]} accessible={false} importantForAccessibility="no-hide-descendants">
      <Svg width="100%" height="100%" preserveAspectRatio="none">
        <Defs>
          <LinearGradient id="glowFade" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={colors.glow} stopOpacity={0.95 * intensity} />
            <Stop offset="0.55" stopColor={colors.glow} stopOpacity={0.35 * intensity} />
            <Stop offset="1" stopColor={colors.glow} stopOpacity={0} />
          </LinearGradient>
          <RadialGradient id="glowBloom" cx="0.88" cy="0.02" rx="0.75" ry="0.55" fx="0.88" fy="0.02">
            <Stop offset="0" stopColor={colors.glow} stopOpacity={intensity} />
            <Stop offset="1" stopColor={colors.glow} stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Rect x="0" y="0" width="100%" height="100%" fill="url(#glowFade)" />
        <Rect x="0" y="0" width="100%" height="100%" fill="url(#glowBloom)" />
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', top: 0, left: 0, right: 0 },
});
