import { Text as RNText, type TextProps as RNTextProps } from 'react-native';

import { type TextVariant, typography, useTheme } from '@/theme';

export type TextTone = 'default' | 'muted' | 'subtle' | 'accent' | 'inverse' | 'danger' | 'success' | 'warning' | 'info';

export interface TextProps extends RNTextProps {
  variant?: TextVariant;
  tone?: TextTone;
  align?: 'left' | 'center' | 'right';
  color?: string;
}

const HEADING_VARIANTS: TextVariant[] = ['display', 'title', 'heading'];

/**
 * Themed text. Follows Dynamic Type all the way for reading sizes; the big display sizes (already
 * 21–40 pt) stop growing at 1.6× so a title still fits a small phone, and wrap instead of clipping.
 */
export function Text({ variant = 'body', tone = 'default', align, color, style, maxFontSizeMultiplier, accessibilityRole, ...rest }: TextProps) {
  const { colors } = useTheme();
  const toneColor: Record<TextTone, string> = {
    default: colors.ink,
    muted: colors.inkMuted,
    subtle: colors.inkSubtle,
    accent: colors.accent,
    inverse: colors.inkInverse,
    danger: colors.danger,
    success: colors.success,
    warning: colors.warning,
    info: colors.info,
  };
  const isHeading = HEADING_VARIANTS.includes(variant);
  return (
    <RNText
      accessibilityRole={accessibilityRole ?? (isHeading ? 'header' : undefined)}
      maxFontSizeMultiplier={maxFontSizeMultiplier ?? (isHeading ? 1.6 : undefined)}
      style={[typography[variant], { color: color ?? toneColor[tone], textAlign: align }, style]}
      {...rest}
    />
  );
}
