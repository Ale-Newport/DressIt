import { Platform, StyleSheet } from 'react-native';

/**
 * DressIt design tokens. Editorial and bright: white pages, near-black ink, large product photos on a
 * soft grey, bold grotesque headlines and one warm accent ("arcilla") used sparingly. A pale sage glow
 * marks the moments of delight (onboarding, empty states). All text pairs meet WCAG AA (≥ 4.5:1) on
 * `background` and `surface`.
 */
export interface Palette {
  background: string;
  surface: string;
  surfaceAlt: string;
  surfaceInverse: string;
  /** Behind product photos and garment cutouts (tiles, calendar days). */
  photo: string;
  ink: string;
  inkMuted: string;
  inkSubtle: string;
  inkInverse: string;
  line: string;
  lineStrong: string;
  accent: string;
  accentInk: string;
  accentSoft: string;
  /** Pale sage used for highlights and the soft gradient of welcome/onboarding screens. */
  glow: string;
  success: string;
  successSoft: string;
  warning: string;
  warningSoft: string;
  danger: string;
  dangerSoft: string;
  info: string;
  infoSoft: string;
  scrim: string;
  skeleton: string;
  skeletonHighlight: string;
}

export const lightPalette: Palette = {
  background: '#FFFFFF',
  surface: '#FFFFFF',
  surfaceAlt: '#F4F4F2',
  surfaceInverse: '#0E0E0E',
  photo: '#F3F3F1',
  ink: '#0E0E0E',
  inkMuted: '#55554F',
  inkSubtle: '#6F6F69',
  inkInverse: '#FFFFFF',
  line: '#EBEBE8',
  lineStrong: '#D3D3CE',
  accent: '#93452D',
  accentInk: '#FFFFFF',
  accentSoft: '#F6E9E3',
  glow: '#DDEBD3',
  success: '#2F6346',
  successSoft: '#E4F0E7',
  warning: '#7A5A12',
  warningSoft: '#F7EFD9',
  danger: '#A3322A',
  dangerSoft: '#F8E3E0',
  info: '#34547A',
  infoSoft: '#E4EBF4',
  scrim: 'rgba(14,14,14,0.42)',
  skeleton: '#F0F0EE',
  skeletonHighlight: '#F8F8F7',
};

export const darkPalette: Palette = {
  background: '#0B0B0B',
  surface: '#151515',
  surfaceAlt: '#1D1D1C',
  surfaceInverse: '#F5F5F3',
  photo: '#1A1A19',
  ink: '#F5F5F3',
  inkMuted: '#B9B9B3',
  inkSubtle: '#9A9A94',
  inkInverse: '#0E0E0E',
  line: '#262625',
  lineStrong: '#3A3A38',
  accent: '#E0957A',
  accentInk: '#1A0F0B',
  accentSoft: '#3A241C',
  glow: '#243020',
  success: '#86C29C',
  successSoft: '#1D2E23',
  warning: '#E2C06C',
  warningSoft: '#33290F',
  danger: '#F08A80',
  dangerSoft: '#3A1D1A',
  info: '#9DBCE3',
  infoSoft: '#1C2735',
  scrim: 'rgba(0,0,0,0.6)',
  skeleton: '#1D1D1C',
  skeletonHighlight: '#262625',
};

export const fonts = {
  display: 'InstrumentSerif_400Regular',
  displayItalic: 'InstrumentSerif_400Regular_Italic',
  sans: 'InstrumentSans_400Regular',
  sansMedium: 'InstrumentSans_500Medium',
  sansSemiBold: 'InstrumentSans_600SemiBold',
  sansBold: 'InstrumentSans_700Bold',
} as const;

export const space = {
  xxs: 2,
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
  xxxl: 32,
  huge: 48,
  giant: 72,
} as const;

export const radius = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  pill: 999,
} as const;

/** Minimum touch target (iOS HIG 44pt, Material 48dp → we use 44 and pad with hitSlop). */
export const touchTarget = 44;

export const hairline = StyleSheet.hairlineWidth;

export type TextVariant =
  | 'display'
  | 'title'
  | 'heading'
  | 'subheading'
  | 'body'
  | 'bodyStrong'
  | 'small'
  | 'smallStrong'
  | 'caption'
  | 'overline'
  | 'button'
  | 'quote';

export const typography: Record<
  TextVariant,
  { fontFamily: string; fontSize: number; lineHeight: number; letterSpacing?: number; textTransform?: 'uppercase' }
> = {
  // Headlines: bold grotesque with tight tracking (fashion-editorial, like a magazine cover line).
  display: { fontFamily: fonts.sansBold, fontSize: 40, lineHeight: 43, letterSpacing: -1.4 },
  title: { fontFamily: fonts.sansBold, fontSize: 30, lineHeight: 34, letterSpacing: -0.9 },
  heading: { fontFamily: fonts.sansSemiBold, fontSize: 21, lineHeight: 26, letterSpacing: -0.4 },
  subheading: { fontFamily: fonts.sansSemiBold, fontSize: 17, lineHeight: 22, letterSpacing: -0.2 },
  body: { fontFamily: fonts.sans, fontSize: 16, lineHeight: 23 },
  bodyStrong: { fontFamily: fonts.sansSemiBold, fontSize: 16, lineHeight: 23 },
  small: { fontFamily: fonts.sans, fontSize: 14, lineHeight: 19 },
  smallStrong: { fontFamily: fonts.sansSemiBold, fontSize: 14, lineHeight: 19 },
  caption: { fontFamily: fonts.sansMedium, fontSize: 12, lineHeight: 16 },
  overline: { fontFamily: fonts.sansSemiBold, fontSize: 11, lineHeight: 14, letterSpacing: 1.2, textTransform: 'uppercase' },
  button: { fontFamily: fonts.sansSemiBold, fontSize: 16, lineHeight: 20, letterSpacing: -0.1 },
  // The serif stays for the occasional editorial flourish (quotes, the wordmark).
  quote: { fontFamily: fonts.displayItalic, fontSize: 22, lineHeight: 27 },
};

export const elevation = {
  card: Platform.select({
    ios: { shadowColor: '#000', shadowOpacity: 0.06, shadowRadius: 14, shadowOffset: { width: 0, height: 6 } },
    default: { elevation: 1 },
  }),
  sheet: Platform.select({
    ios: { shadowColor: '#000', shadowOpacity: 0.16, shadowRadius: 24, shadowOffset: { width: 0, height: -4 } },
    default: { elevation: 12 },
  }),
  /**
   * Soft contact shadow for background-free cutouts. On iOS a layer without background colour
   * casts its shadow from the image's alpha, so it hugs the garment's outline. Android's
   * elevation can't follow alpha, so cutouts stay flat there.
   */
  cutout: Platform.select({
    ios: { shadowColor: '#2b2118', shadowOpacity: 0.2, shadowRadius: 7, shadowOffset: { width: 0, height: 5 } },
    default: {},
  }),
};

export const motion = {
  fast: 140,
  base: 220,
  slow: 360,
  /** Springs for presses, sheets and the add button (react-native-reanimated withSpring). */
  spring: { damping: 18, stiffness: 240, mass: 0.9 },
  springSoft: { damping: 22, stiffness: 160, mass: 1 },
} as const;
