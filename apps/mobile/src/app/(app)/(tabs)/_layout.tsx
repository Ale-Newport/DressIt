import { NativeTabs } from 'expo-router/native-tabs';
import { useTranslation } from 'react-i18next';

import { useTheme } from '@/theme';

/**
 * The four sections of the app in the system tab bar (UITabBarController: Liquid Glass on iOS 26, SF
 * Symbols, minimises while a list scrolls down). Each tab keeps its own stack, scroll position and
 * state. "Añadir" is an action, not a section, so it lives in the toolbar of Hoy and Armario
 * (route `/add`, a native sheet) rather than in the tab bar.
 */
export default function TabsLayout() {
  const { t } = useTranslation();
  const { colors } = useTheme();
  return (
    <NativeTabs tintColor={colors.ink} minimizeBehavior="onScrollDown">
      <NativeTabs.Trigger name="(hoy)" testID="tab-home">
        <NativeTabs.Trigger.Icon sf={{ default: 'sun.max', selected: 'sun.max.fill' }} md="wb_sunny" />
        <NativeTabs.Trigger.Label>{t('tabs.home')}</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="armario" testID="tab-armario">
        <NativeTabs.Trigger.Icon sf="hanger" md="checkroom" />
        <NativeTabs.Trigger.Label>{t('tabs.wardrobe')}</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="calendario" testID="tab-calendario">
        <NativeTabs.Trigger.Icon sf="calendar" md="calendar_month" />
        <NativeTabs.Trigger.Label>{t('tabs.calendar')}</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="descubrir" testID="tab-descubrir">
        <NativeTabs.Trigger.Icon sf={{ default: 'bag', selected: 'bag.fill' }} md="shopping_bag" />
        <NativeTabs.Trigger.Label>{t('tabs.discover')}</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}
