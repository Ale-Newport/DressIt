import { useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import { StyleSheet, type TextInputInstance, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { errorMessage } from '@/api/client';
import { SUPABASE_AUTH, useLogin, useRequestPasswordReset } from '@/api/hooks/auth';
import { AuthTopBar } from '@/components/onboarding/AuthTopBar';
import { GlowBackdrop } from '@/components/onboarding/GlowBackdrop';
import { KeyboardScreen, useKeyboardScreen, useKeyboardVisible } from '@/components/onboarding/KeyboardScreen';
import { Button, OfflineBanner, Text, TextField } from '@/components/ui';
import { space } from '@/theme';

export default function LoginScreen() {
  const { t } = useTranslation('auth');
  const router = useRouter();
  const login = useLogin();
  const reset = useRequestPasswordReset();
  const keyboardVisible = useKeyboardVisible();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);

  const submit = () => {
    if (!email.trim() || !password) {
      setLocalError(t('login.invalid'));
      return;
    }
    setLocalError(null);
    // On success the session flips and the root navigator shows the app (or onboarding).
    login.mutate({ email: email.trim().toLowerCase(), password });
  };

  const forgot = () => {
    if (!email.trim()) {
      setLocalError(t('login.forgotNeedsEmail'));
      return;
    }
    setLocalError(null);
    login.reset();
    reset.mutate(email.trim().toLowerCase());
  };

  const error = localError ?? (login.isError ? errorMessage(login.error) : reset.isError ? errorMessage(reset.error) : null);

  return (
    <KeyboardScreen
      testID="login-screen"
      backdrop={<GlowBackdrop height={0.5} intensity={0.8} />}
      header={<AuthTopBar />}
      footer={
        <>
          <Button label={t('login.submit')} onPress={submit} loading={login.isPending} fullWidth testID="login-submit" />
          {/* While typing, only the primary action stays above the keyboard. */}
          {keyboardVisible ? null : <Button label={t('login.noAccount')} variant="ghost" onPress={() => router.replace('/register')} fullWidth testID="login-to-register" />}
        </>
      }
    >
      <LoginFields email={email} setEmail={setEmail} password={password} setPassword={setPassword} submit={submit} error={error} />
      {SUPABASE_AUTH ? (
        reset.isSuccess ? (
          <Text variant="small" tone="muted" accessibilityLiveRegion="polite" testID="login-forgot-sent">
            {t('login.forgotSent')}
          </Text>
        ) : (
          <Button label={t('login.forgot')} variant="ghost" size="sm" onPress={forgot} loading={reset.isPending} testID="login-forgot" />
        )
      ) : null}
    </KeyboardScreen>
  );
}

function LoginFields({
  email,
  setEmail,
  password,
  setPassword,
  submit,
  error,
}: {
  email: string;
  setEmail: (v: string) => void;
  password: string;
  setPassword: (v: string) => void;
  submit: () => void;
  error: string | null;
}) {
  const { t } = useTranslation('auth');
  const { onFieldFocus } = useKeyboardScreen();
  const passwordRef = useRef<TextInputInstance>(null);
  return (
    <>
      <View style={styles.hero}>
        <Text variant="display">{t('login.title')}</Text>
        <Text variant="body" tone="muted">
          {t('login.subtitle')}
        </Text>
      </View>
      <OfflineBanner />
      <TextField
        label={t('login.email')}
        value={email}
        onChangeText={setEmail}
        autoCapitalize="none"
        autoComplete="email"
        keyboardType="email-address"
        textContentType="username"
        returnKeyType="next"
        submitBehavior="submit"
        onSubmitEditing={() => passwordRef.current?.focus()}
        onFocus={onFieldFocus}
        testID="login-email"
      />
      <TextField
        ref={passwordRef}
        label={t('login.password')}
        value={password}
        onChangeText={setPassword}
        secureToggle
        autoComplete="current-password"
        textContentType="password"
        returnKeyType="go"
        onSubmitEditing={submit}
        onFocus={onFieldFocus}
        testID="login-password"
      />
      {error ? (
        <Text variant="small" tone="danger" accessibilityRole="alert" testID="login-error">
          {error}
        </Text>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  hero: { gap: space.sm, paddingTop: space.md, paddingBottom: space.sm },
});
