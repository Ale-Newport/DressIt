import { Stack } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { fonts, useTheme } from '@/theme';

export const unstable_settings = { anchor: 'welcome' };

export default function AuthLayout() {
  const { colors } = useTheme();
  const { t } = useTranslation();
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: colors.background },
        headerStyle: { backgroundColor: colors.background },
        headerShadowVisible: false,
        headerTintColor: colors.ink,
        headerTitleStyle: { fontFamily: fonts.sansSemiBold },
        headerBackTitleStyle: { fontFamily: fonts.sans },
        headerBackButtonDisplayMode: 'minimal',
      }}
    >
      <Stack.Screen name="welcome" options={{ title: t('nav.welcome') }} />
      {/* Login and register draw their own back button over the glow gradient. */}
      <Stack.Screen name="login" options={{ title: t('nav.login') }} />
      <Stack.Screen name="register" options={{ title: t('nav.register') }} />
      <Stack.Screen name="reset" options={{ title: t('nav.reset') }} />
    </Stack>
  );
}
