const mockInit = jest.fn();

jest.mock('@sentry/react-native', () => ({
  init: mockInit,
  expoRouterIntegration: () => ({}),
}));
jest.mock('expo-constants', () => ({
  expoConfig: { version: '0.2.0', ios: { buildNumber: '1' }, android: { versionCode: 1 } },
}));

const original = process.env;
afterEach(() => {
  process.env = original;
  mockInit.mockClear();
});

it.each([
  [false, 'production', 'simulator'],
  [false, 'development', 'simulator'],
  [true, 'production', 'production'],
  [true, 'staging', 'staging'],
] as const)('reports isDevice=%s with %s configuration under %s', (isDevice, env, expected) => {
  process.env = { ...original, EXPO_PUBLIC_APP_ENV: env, EXPO_PUBLIC_SENTRY_DSN: 'https://test@example.invalid/1' };
  jest.isolateModules(() => {
    jest.doMock('expo-device', () => ({ isDevice }));
    require('@/lib/sentry').initSentry();
  });
  expect(mockInit).toHaveBeenCalledWith(expect.objectContaining({
    environment: expected, release: '0.2.0+1', dist: '1', sendDefaultPii: false,
  }));
});
