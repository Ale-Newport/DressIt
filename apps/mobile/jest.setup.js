/* eslint-env jest */
jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'));
jest.mock('@react-native-community/netinfo', () => require('@react-native-community/netinfo/jest/netinfo-mock.js'));
jest.mock('react-native-reanimated', () => require('react-native-reanimated/mock'));
// Gesture handler's native runtime (worklets) does not exist in Jest: gestures become plain views
// (sheets' swipe-to-close, the calendar's swipe, the onboarding sliders). Tests that need more mock it again.
jest.mock('react-native-gesture-handler', () => {
  const RN = require('react-native');
  const passthrough = ({ children }) => children;
  return { GestureDetector: passthrough, usePanGesture: () => ({}), useTapGesture: () => ({}), ScrollView: RN.ScrollView, GestureHandlerRootView: RN.View, FlatList: RN.FlatList };
});
jest.mock('expo-haptics', () => ({
  selectionAsync: jest.fn(() => Promise.resolve()),
  impactAsync: jest.fn(() => Promise.resolve()),
  notificationAsync: jest.fn(() => Promise.resolve()),
  ImpactFeedbackStyle: { Light: 'light', Medium: 'medium', Heavy: 'heavy' },
  NotificationFeedbackType: { Success: 'success', Warning: 'warning', Error: 'error' },
}));
jest.mock('@expo/vector-icons/Feather', () => {
  const { Text } = require('react-native');
  const Icon = ({ name, ...rest }) => require('react').createElement(Text, rest, name);
  Icon.glyphMap = {};
  return { __esModule: true, default: Icon };
});

// RevenueCat is native-only (its JS ships as ESM); tests never configure it (no key), so inert stubs do.
jest.mock('react-native-purchases', () => ({
  __esModule: true,
  default: { configure: jest.fn(), logIn: jest.fn(), logOut: jest.fn(), getOfferings: jest.fn(async () => ({ current: null })), restorePurchases: jest.fn(), showManageSubscriptions: jest.fn() },
}));
jest.mock('react-native-purchases-ui', () => ({
  __esModule: true,
  default: { presentPaywall: jest.fn() },
  PAYWALL_RESULT: { NOT_PRESENTED: 'NOT_PRESENTED', ERROR: 'ERROR', CANCELLED: 'CANCELLED', PURCHASED: 'PURCHASED', RESTORED: 'RESTORED' },
}));

// react-native-keyboard-controller: the library's own Jest doubles (views become plain views).
jest.mock('react-native-keyboard-controller', () => require('react-native-keyboard-controller/jest'));

// SwiftUI controls (@expo/ui) are native-only. Modifiers become plain descriptors; the segmented
// Picker renders one pressable "tab" per option (testID from accessibilityIdentifier, selected state,
// press selects), so tests drive it like the JS control it replaces. DatePicker renders a placeholder.
jest.mock('@expo/ui/swift-ui/modifiers', () =>
  new Proxy({}, { get: (_t, name) => (name === '__esModule' ? true : (...args) => ({ $type: name, args })) }),
);
jest.mock('@expo/ui/swift-ui', () => {
  const React = require('react');
  const RN = require('react-native');
  const arg = (modifiers, type) => modifiers?.find((m) => m && m.$type === type)?.args?.[0];
  const PickerContext = React.createContext(null);
  const Host = ({ children, style }) => React.createElement(RN.View, { style }, children);
  const Picker = ({ selection, onSelectionChange, modifiers, children }) =>
    React.createElement(
      PickerContext.Provider,
      { value: { selection, onSelectionChange } },
      React.createElement(RN.View, { accessibilityRole: 'tablist', accessibilityLabel: arg(modifiers, 'accessibilityLabel') }, children),
    );
  const Text = ({ modifiers, children }) => {
    const picker = React.useContext(PickerContext);
    const tag = arg(modifiers, 'tag');
    const testID = arg(modifiers, 'accessibilityIdentifier');
    if (picker && tag !== undefined) {
      return React.createElement(
        RN.Pressable,
        { testID, accessibilityRole: 'tab', accessibilityState: { selected: picker.selection === tag }, onPress: () => picker.onSelectionChange?.(tag) },
        React.createElement(RN.Text, null, children),
      );
    }
    return React.createElement(RN.Text, { testID }, children);
  };
  const DatePicker = ({ modifiers, selection }) =>
    React.createElement(RN.View, { testID: arg(modifiers, 'accessibilityIdentifier'), accessibilityLabel: arg(modifiers, 'accessibilityLabel'), accessibilityValue: { text: selection ? selection.toISOString() : '' } });
  return { __esModule: true, Host, Picker, Text, DatePicker };
});

// Native views with no Jest double of their own.
jest.mock('react-native-webview', () => ({ __esModule: true, default: require('react-native').View, WebView: require('react-native').View }));
jest.mock('expo-router/react-navigation', () => ({ useHeaderHeight: () => 100 }));
jest.mock('@shopify/flash-list', () => ({ FlashList: require('react-native').FlatList }));

require('./src/i18n');
