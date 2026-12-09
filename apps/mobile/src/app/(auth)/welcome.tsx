import type { StyleId } from '@dressit/shared';
import * as AppleAuthentication from 'expo-apple-authentication';
import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Platform, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import Animated, { useAnimatedStyle, useSharedValue, withDelay, withSpring } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { errorMessage } from '@/api/client';
import { LegalLinks } from '@/components/legal/LegalLinks';
import { GlowBackdrop } from '@/components/onboarding/GlowBackdrop';
import { STYLE_IMAGES } from '@/components/onboarding/styleImages';
import { Badge, Button, Text } from '@/components/ui';
import { SUPABASE_AUTH, useAppleSignIn, useLogin } from '@/api/hooks/auth';
import { useSession } from '@/state/session';
import { fonts, motion, radius, space, useTheme } from '@/theme';

const COLLAGE: Array<{ id: StyleId; rotate: number; x: number; y: number }> = [
  { id: 'minimalista', rotate: -7, x: -0.3, y: 18 },
  { id: 'elegante', rotate: 7, x: 0.3, y: 18 },
  { id: 'casual', rotate: 0, x: 0, y: 0 },
];

/**
 * Local simulator builds only: EXPO_PUBLIC_DEV_EMAIL / EXPO_PUBLIC_DEV_PASSWORD (the project's demo
 * account, set inline when building for the simulator against a local API) add a one-tap sign-in, since
 * the simulator cannot paste text. Never set for store builds (apps/mobile/scripts/testflight.sh).
 */
// __DEV__ first: a release bundle drops the whole expression, so the values never ship even if set.
const DEV_LOGIN = __DEV__ && process.env.EXPO_PUBLIC_DEV_EMAIL && process.env.EXPO_PUBLIC_DEV_PASSWORD ? { email: process.env.EXPO_PUBLIC_DEV_EMAIL, password: process.env.EXPO_PUBLIC_DEV_PASSWORD } : null;

function DevLogin() {
  const login = useLogin();
  return (
    <Button label="Entrar con la cuenta de prueba (simulador)" variant="ghost" size="sm" loading={login.isPending} onPress={() => DEV_LOGIN && login.mutate(DEV_LOGIN)} testID="welcome-dev-login" />
  );
}

export default function WelcomeScreen() {
  const { t } = useTranslation('auth');
  const { colors } = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const { expiredNotice, dismissExpiredNotice } = useSession();
  // Photo collage scales with the screen so the actions always fit on small phones.
  const cardHeight = Math.max(130, Math.min(230, height * 0.25));

  return (
    <View style={[styles.fill, { backgroundColor: colors.background }]} testID="welcome-screen">
      <GlowBackdrop height={0.7} />
      <ScrollView
        contentContainerStyle={[styles.content, { paddingTop: insets.top + space.lg, paddingBottom: Math.max(insets.bottom, space.lg) }]}
        showsVerticalScrollIndicator={false}
        bounces={false}
      >
        <View style={styles.brand}>
          <Text style={[styles.wordmark, { color: colors.ink }]} accessibilityRole="header" maxFontSizeMultiplier={1.2}>
            DressIt
          </Text>
          <Text variant="overline" tone="muted">
            {t('welcome.overline')}
          </Text>
        </View>

        <View style={[styles.collage, { height: cardHeight + 40 }]} accessible={false} importantForAccessibility="no-hide-descendants">
          {COLLAGE.map((c, i) => (
            <CollageCard key={c.id} id={c.id} index={i} rotate={c.rotate} x={c.x * cardHeight * 1.05} y={c.y} height={cardHeight} />
          ))}
        </View>

        <View style={styles.hero}>
          <Text variant="display">{t('welcome.title')}</Text>
          <Text variant="body" tone="muted">
            {t('welcome.body')}
          </Text>
        </View>

        {expiredNotice ? (
          <View accessibilityLiveRegion="polite">
            <Badge label={t('sessionExpired')} tone="warning" icon="clock" />
          </View>
        ) : null}

        <View style={styles.actions}>
          {SUPABASE_AUTH && Platform.OS === 'ios' ? <AppleSignIn onStart={dismissExpiredNotice} /> : null}
          <Button
            label={t('welcome.register')}
            fullWidth
            onPress={() => {
              dismissExpiredNotice();
              router.push('/register');
            }}
            testID="welcome-register"
          />
          <Button
            label={t('welcome.login')}
            variant="secondary"
            fullWidth
            onPress={() => {
              dismissExpiredNotice();
              router.push('/login');
            }}
            testID="welcome-login"
          />
          <Text variant="caption" tone="muted" align="center">
            {t('welcome.privacy')}
          </Text>
          {DEV_LOGIN ? <DevLogin /> : null}
        </View>
      </ScrollView>
    </View>
  );
}

/** Apple's own button (HIG): black on light, white on dark, same height and corners as ours. */
function AppleSignIn({ onStart }: { onStart: () => void }) {
  const { t } = useTranslation('auth');
  const { scheme } = useTheme();
  const apple = useAppleSignIn();
  const [available, setAvailable] = useState(false);
  useEffect(() => {
    AppleAuthentication.isAvailableAsync().then(setAvailable, () => setAvailable(false));
  }, []);
  if (!available) return null;
  return (
    <View style={{ gap: space.sm }}>
      <AppleAuthentication.AppleAuthenticationButton
        buttonType={AppleAuthentication.AppleAuthenticationButtonType.CONTINUE}
        buttonStyle={scheme === 'dark' ? AppleAuthentication.AppleAuthenticationButtonStyle.WHITE : AppleAuthentication.AppleAuthenticationButtonStyle.BLACK}
        cornerRadius={25}
        style={[styles.apple, apple.isPending ? { opacity: 0.6 } : null]}
        onPress={() => {
          if (apple.isPending) return;
          onStart();
          apple.mutate();
        }}
        testID="welcome-apple"
      />
      {apple.isError ? (
        <Text variant="small" tone="danger" align="center" accessibilityRole="alert" testID="welcome-apple-error">
          {errorMessage(apple.error)}
        </Text>
      ) : null}
      <Text variant="caption" tone="muted" align="center">
        {t('welcome.appleTerms')}
      </Text>
      <LegalLinks testID="welcome-legal" />
    </View>
  );
}

function CollageCard({ id, index, rotate, x, y, height }: { id: StyleId; index: number; rotate: number; x: number; y: number; height: number }) {
  const { colors, reduceMotion } = useTheme();
  const t = useSharedValue(reduceMotion ? 1 : 0);
  useEffect(() => {
    if (!reduceMotion) t.value = withDelay(120 + index * 110, withSpring(1, motion.springSoft));
  }, [index, reduceMotion, t]);
  const style = useAnimatedStyle(() => ({
    opacity: Math.min(1, t.value * 1.4),
    transform: [{ translateX: x * t.value }, { translateY: y + (1 - t.value) * 36 }, { rotate: `${rotate * t.value}deg` }],
  }));
  return (
    <Animated.View style={[styles.card, { height, width: height * 0.8, backgroundColor: colors.photo, borderColor: colors.background }, style]}>
      <Image source={STYLE_IMAGES[id]} style={StyleSheet.absoluteFill} contentFit="cover" accessible={false} />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { flexGrow: 1, paddingHorizontal: space.xxl, justifyContent: 'space-between', gap: space.xl },
  brand: { gap: space.xs },
  wordmark: { fontFamily: fonts.sansBold, fontSize: 34, lineHeight: 38, letterSpacing: -1.2 },
  collage: { alignItems: 'center', justifyContent: 'center' },
  card: { position: 'absolute', borderRadius: radius.lg, overflow: 'hidden', borderWidth: 3 },
  hero: { gap: space.md },
  actions: { gap: space.md },
  apple: { height: 50, width: '100%' },
});
