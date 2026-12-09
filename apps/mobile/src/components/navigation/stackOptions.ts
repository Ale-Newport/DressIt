import type { NativeStackNavigationOptions } from 'expo-router';
import { useMemo } from 'react';
import { Platform } from 'react-native';

import { fonts, useTheme } from '@/theme';

/** iOS 26 and later draw bars and tab bars with Liquid Glass and scroll-edge effects. */
export const LIQUID_GLASS = Platform.OS === 'ios' && Number.parseInt(String(Platform.Version), 10) >= 26;

/**
 * Header options shared by every native stack: system back button (chevron only), ink tint, the app's
 * sans for titles. Pushed screens keep an opaque header in the page colour so layouts that do not
 * scroll start below it.
 */
export function useStackScreenOptions(): NativeStackNavigationOptions {
  const { colors } = useTheme();
  return useMemo<NativeStackNavigationOptions>(
    () => ({
      headerShown: true,
      headerTransparent: false,
      headerStyle: { backgroundColor: colors.background },
      headerShadowVisible: false,
      headerTintColor: colors.ink,
      headerTitleStyle: { fontFamily: fonts.sansSemiBold, color: colors.ink },
      headerBackTitleStyle: { fontFamily: fonts.sans },
      headerBackButtonDisplayMode: 'minimal',
      contentStyle: { backgroundColor: colors.background },
    }),
    [colors],
  );
}

/**
 * The root screen of a tab: a large title that collapses into the bar as the list scrolls. On iOS 26
 * the bar is transparent and the system blurs the content under it (scroll-edge effect); earlier
 * versions get the system material. The screen's first scroll view must use
 * `contentInsetAdjustmentBehavior="automatic"` (the `Screen` component does).
 */
export function useTabRootOptions(title: string): NativeStackNavigationOptions {
  const { colors } = useTheme();
  return useMemo<NativeStackNavigationOptions>(
    () => ({
      title,
      headerLargeTitleEnabled: true,
      headerTransparent: Platform.OS === 'ios',
      headerStyle: Platform.OS === 'ios' ? undefined : { backgroundColor: colors.background },
      headerBlurEffect: Platform.OS === 'ios' && !LIQUID_GLASS ? 'systemChromeMaterial' : undefined,
      headerLargeStyle: { backgroundColor: 'transparent' },
      headerLargeTitleShadowVisible: false,
      headerLargeTitleStyle: { fontFamily: fonts.sansBold, color: colors.ink },
    }),
    [title, colors],
  );
}
