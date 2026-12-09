import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { type HostInstance, Keyboard, Platform, ScrollView, type ScrollViewInstance, StyleSheet, TextInput, useWindowDimensions, View, type ViewStyle } from 'react-native';
import { useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { space, useTheme } from '@/theme';

const REVEAL_MARGIN = space.lg;

interface KeyboardScreenContextValue {
  /** Scrolls the focused field into view above the footer (call from a field's onFocus). */
  onFieldFocus: () => void;
}

const KeyboardScreenContext = createContext<KeyboardScreenContextValue>({ onFieldFocus: () => {} });

export const useKeyboardScreen = () => useContext(KeyboardScreenContext);

/**
 * Bottom padding that follows the keyboard frame by frame, including the interactive swipe-down
 * (react-native-keyboard-controller, which owns the keyboard events app-wide): the safe-area inset
 * while the keyboard is hidden, the keyboard height while it is shown. Applied to a full-height
 * column, it keeps whatever sits at the bottom (the primary button) above the keyboard.
 */
export function useKeyboardInsetStyle() {
  const insets = useSafeAreaInsets();
  const { height } = useReanimatedKeyboardAnimation();
  const bottom = Math.max(insets.bottom, space.sm);
  // `height` goes from 0 to -keyboardHeight.
  return useAnimatedStyle(() => ({ paddingBottom: Math.max(-height.value, bottom) }));
}

/** Whether the software keyboard is (about to be) shown. */
export function useKeyboardVisible(): boolean {
  const [visible, setVisible] = useState(() => Keyboard.isVisible());
  useEffect(() => {
    const show = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', () => setVisible(true));
    const hide = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', () => setVisible(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  return visible;
}

export interface KeyboardScreenProps {
  /** Fixed top area (back button, progress…), under the status bar. */
  header?: ReactNode;
  /** Scrolling body. */
  children: ReactNode;
  /** Pinned under the body and always above the keyboard (primary actions). */
  footer?: ReactNode;
  /** Decoration behind everything (e.g. the glow gradient). */
  backdrop?: ReactNode;
  contentContainerStyle?: ViewStyle;
  testID?: string;
  /** testID for the scroll view (e2e scrolling). */
  scrollTestID?: string;
}

/**
 * Screen layout for forms: the column shrinks with the keyboard so the footer button rides on top
 * of it, and when the keyboard opens (or focus moves to another field) the focused field is
 * scrolled into the visible area between the header and the footer. Safe areas included.
 */
export function KeyboardScreen({ header, children, footer, backdrop, contentContainerStyle, testID, scrollTestID }: KeyboardScreenProps) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const padding = useKeyboardInsetStyle();
  const scrollRef = useRef<ScrollViewInstance>(null);
  const footerRef = useRef<HostInstance>(null);
  const offset = useRef(0);

  const reveal = useCallback(() => {
    const input = TextInput.State.currentlyFocusedInput();
    const scroll = scrollRef.current;
    if (!input || !scroll) return;
    const keyboardTop = windowHeight - (Keyboard.metrics()?.height ?? 0);
    const apply = (visibleBottom: number) =>
      input.measureInWindow((_x, y, _w, h) => {
        const overflow = y + h + REVEAL_MARGIN - visibleBottom;
        if (overflow > 0) scroll.scrollTo({ y: offset.current + overflow, animated: true });
      });
    if (footerRef.current) footerRef.current.measureInWindow((_x, y) => apply(Math.min(y, keyboardTop)));
    else apply(keyboardTop);
  }, [windowHeight]);

  useEffect(() => {
    const sub = Keyboard.addListener('keyboardDidShow', () => reveal());
    return () => sub.remove();
  }, [reveal]);

  const ctx = useMemo<KeyboardScreenContextValue>(
    () => ({
      onFieldFocus: () => {
        // When the keyboard is already up, keyboardDidShow won't fire again on Android.
        if (Keyboard.isVisible()) setTimeout(reveal, 60);
      },
    }),
    [reveal],
  );

  return (
    <KeyboardScreenContext.Provider value={ctx}>
      <View style={[styles.fill, { backgroundColor: colors.background }]} testID={testID}>
        {backdrop}
        <Animated.View style={[styles.fill, { paddingTop: insets.top }, padding]}>
          {header}
          <ScrollView
            ref={scrollRef}
            style={styles.fill}
            contentContainerStyle={[styles.content, contentContainerStyle]}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="interactive"
            showsVerticalScrollIndicator={false}
            scrollEventThrottle={32}
            onScroll={(e) => {
              offset.current = e.nativeEvent.contentOffset.y;
            }}
            testID={scrollTestID}
          >
            {children}
          </ScrollView>
          {footer ? (
            <View ref={footerRef} style={styles.footer}>
              {footer}
            </View>
          ) : null}
        </Animated.View>
      </View>
    </KeyboardScreenContext.Provider>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { paddingHorizontal: space.xxl, paddingBottom: space.xxl, gap: space.lg, flexGrow: 1 },
  footer: { paddingHorizontal: space.xxl, paddingTop: space.md, gap: space.xs },
});
