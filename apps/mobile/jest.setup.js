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

require('./src/i18n');
