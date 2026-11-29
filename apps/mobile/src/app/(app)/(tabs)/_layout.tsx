import * as Haptics from 'expo-haptics';
import { Tabs, type BottomTabBarProps } from 'expo-router/js-tabs';
import { useTranslation } from 'react-i18next';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { QuickAddProvider, useQuickAdd } from '@/components/add/QuickAdd';
import { Icon, type IconName, Text } from '@/components/ui';
import { hairline, motion, space, useTheme } from '@/theme';

const TAB_ICONS: Record<string, IconName> = {
  index: 'sun',
  armario: 'grid',
  calendario: 'calendar',
  descubrir: 'shopping-bag',
};

/** Where the centre "+" sits: after the first two tabs. */
const ADD_AFTER = 2;

/**
 * White, quiet tab bar: line icons with a short label, the selected one in ink, and a black "+" in the
 * centre that opens "Añadir" (camera and photos first) from any tab.
 * Uses the navigator's own BottomTabBarProps (Expo Router 58: `emitter` + `navigateToTab`).
 */
function DressItTabBar({ state, descriptors, emitter, navigateToTab }: BottomTabBarProps) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { t } = useTranslation();
  const quickAdd = useQuickAdd();
  const tabs = state.routes.map((route, index) => {
    const focused = state.index === index;
    const options = descriptors[route.key]?.options ?? {};
    const label = options.title ?? route.name;
    return (
      <Pressable
        key={route.key}
        accessibilityRole="tab"
        accessibilityState={{ selected: focused }}
        accessibilityLabel={options.tabBarAccessibilityLabel ?? label}
        testID={options.tabBarButtonTestID ?? `tab-${route.name}`}
        onPress={() => {
          const event = emitter.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
          if (!focused && !event.defaultPrevented) {
            Haptics.selectionAsync().catch(() => {});
            navigateToTab(route.key);
          }
        }}
        style={styles.tab}
      >
        <Icon name={TAB_ICONS[route.name] ?? 'circle'} size={22} color={focused ? colors.ink : colors.inkSubtle} />
        <Text variant="caption" color={focused ? colors.ink : colors.inkSubtle} numberOfLines={1} maxFontSizeMultiplier={1.2} style={styles.label}>
          {label}
        </Text>
      </Pressable>
    );
  });
  tabs.splice(ADD_AFTER, 0, <AddButton key="add" onPress={quickAdd.open} label={t('tabs.add')} />);
  return (
    <View
      accessibilityRole="tablist"
      style={[styles.bar, { backgroundColor: colors.background, borderTopColor: colors.line, paddingBottom: Math.max(insets.bottom - 6, space.sm) }]}
    >
      {tabs}
    </View>
  );
}

function AddButton({ onPress, label }: { onPress: () => void; label: string }) {
  const { colors } = useTheme();
  const scale = useSharedValue(1);
  const style = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      testID="tab-add"
      onPress={onPress}
      onPressIn={() => {
        scale.value = withSpring(0.9, motion.spring);
      }}
      onPressOut={() => {
        scale.value = withSpring(1, motion.spring);
      }}
      style={styles.addSlot}
      hitSlop={6}
    >
      <Animated.View style={[styles.add, { backgroundColor: colors.ink }, style]}>
        <Icon name="plus" size={26} color={colors.inkInverse} />
      </Animated.View>
    </Pressable>
  );
}

export default function TabsLayout() {
  const { t } = useTranslation();
  return (
    <QuickAddProvider>
      <Tabs
        tabBar={(props) => <DressItTabBar {...props} />}
        screenOptions={{ headerShown: false, animation: Platform.OS === 'ios' ? 'fade' : 'none' }}
      >
        <Tabs.Screen name="index" options={{ title: t('tabs.home'), tabBarButtonTestID: 'tab-home' }} />
        <Tabs.Screen name="armario" options={{ title: t('tabs.wardrobe'), tabBarButtonTestID: 'tab-armario' }} />
        <Tabs.Screen name="calendario" options={{ title: t('tabs.calendar'), tabBarButtonTestID: 'tab-calendario' }} />
        <Tabs.Screen name="descubrir" options={{ title: t('tabs.discover'), tabBarButtonTestID: 'tab-descubrir' }} />
      </Tabs>
    </QuickAddProvider>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'flex-start', borderTopWidth: hairline, paddingTop: 6 },
  tab: { flex: 1, alignItems: 'center', gap: 3, minHeight: 50, paddingTop: 4 },
  label: { fontSize: 11, lineHeight: 13 },
  addSlot: { flex: 1, alignItems: 'center', minHeight: 50 },
  add: { width: 50, height: 50, borderRadius: 25, alignItems: 'center', justifyContent: 'center', marginTop: -2 },
});
