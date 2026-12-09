import { type ReactNode, useState } from 'react';
import { RefreshControl, type ScrollViewProps, StyleSheet, View, type ViewStyle } from 'react-native';
import { KeyboardAwareScrollView, KeyboardStickyView } from 'react-native-keyboard-controller';
import { type Edge, SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { space, useTheme } from '@/theme';

import { Text } from './Text';

export interface ScreenProps {
  children: ReactNode;
  /** Wrap in a ScrollView (default true). */
  scroll?: boolean;
  /**
   * Safe-area edges to pad. Screens with an opaque native header only need `bottom` (the default).
   * Tab roots pass `[]`: their transparent large-title header and the tab bar inset the scroll view
   * through `contentInsetAdjustmentBehavior`.
   */
  edges?: Edge[];
  padded?: boolean;
  refreshing?: boolean;
  onRefresh?: () => void;
  contentStyle?: ViewStyle;
  /** Sticky actions under the content; they ride above the keyboard while it is open. */
  footer?: ReactNode;
  testID?: string;
  scrollProps?: Omit<ScrollViewProps, 'children'>;
}

/**
 * A page. The scroll view keeps the focused field (and the sticky footer with its submit button)
 * above the keyboard.
 */
export function Screen({ children, scroll = true, edges = ['bottom'], padded = true, refreshing, onRefresh, contentStyle, footer, testID, scrollProps }: ScreenProps) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const [footerHeight, setFooterHeight] = useState(0);
  const content = [padded && styles.padded, contentStyle];
  const bare = !edges.length && !footer && scroll;
  const body = scroll ? (
    <KeyboardAwareScrollView
      contentContainerStyle={[styles.scrollContent, ...content]}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="interactive"
      contentInsetAdjustmentBehavior="automatic"
      bottomOffset={footer ? footerHeight + space.lg : space.xxl}
      refreshControl={onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} tintColor={colors.inkMuted} /> : undefined}
      testID={bare ? testID : undefined}
      style={{ backgroundColor: colors.background }}
      {...scrollProps}
    >
      {children}
    </KeyboardAwareScrollView>
  ) : (
    <View style={[styles.fill, ...content]}>{children}</View>
  );
  const sticky = footer ? (
    // The container already pads for the home indicator, which the open keyboard covers.
    <KeyboardStickyView offset={{ closed: 0, opened: edges.includes('bottom') ? insets.bottom : 0 }}>
      <View
        onLayout={(e) => setFooterHeight(e.nativeEvent.layout.height)}
        style={[styles.footer, { borderTopColor: colors.line, backgroundColor: colors.background }]}
      >
        {footer}
      </View>
    </KeyboardStickyView>
  ) : null;

  if (bare) return body;
  return (
    <SafeAreaView edges={edges} style={[styles.fill, { backgroundColor: colors.background }]} testID={testID}>
      {body}
      {sticky}
    </SafeAreaView>
  );
}

export interface ScreenHeaderProps {
  title: string;
  subtitle?: string | null;
  right?: ReactNode;
  style?: ViewStyle;
  testID?: string;
}

/** Large in-page header, for the few screens whose native header has no title. */
export function ScreenHeader({ title, subtitle, right, style, testID }: ScreenHeaderProps) {
  return (
    <View style={[styles.header, style]} testID={testID}>
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant="title">{title}</Text>
        {subtitle ? (
          <Text variant="body" tone="muted">
            {subtitle}
          </Text>
        ) : null}
      </View>
      {right ? <View style={styles.headerRight}>{right}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  padded: { paddingHorizontal: space.xl },
  scrollContent: { paddingBottom: space.huge, gap: space.xl },
  footer: { paddingHorizontal: space.xl, paddingTop: space.md, paddingBottom: space.sm, borderTopWidth: StyleSheet.hairlineWidth, gap: space.sm },
  header: { flexDirection: 'row', alignItems: 'flex-end', gap: space.md, paddingTop: space.lg },
  headerRight: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
});
