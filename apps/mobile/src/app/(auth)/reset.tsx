import * as WebBrowser from 'expo-web-browser';
import { useLocalSearchParams } from 'expo-router';
import { useRef, useState } from 'react';
import { StyleSheet, type TextInputInstance, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { asApiError, errorMessage } from '@/api/client';
import { useRequestPasswordReset, useResetPassword } from '@/api/hooks/auth';
import { AuthTopBar } from '@/components/onboarding/AuthTopBar';
import { GlowBackdrop } from '@/components/onboarding/GlowBackdrop';
import { KeyboardScreen, useKeyboardScreen, useKeyboardVisible } from '@/components/onboarding/KeyboardScreen';
import { Button, OfflineBanner, Text, TextField } from '@/components/ui';
import { legalUrl } from '@/lib/legal';
import { space } from '@/theme';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CODE_RE = /^\d{6}$/;

/**
 * Password recovery from «¿Olvidaste tu contraseña?»: the API emails a 6-digit code; the code and a new
 * password sign this device in (and every other session out). The auth guard then opens the app.
 */
export default function ResetPasswordScreen() {
  const { t } = useTranslation('auth');
  const params = useLocalSearchParams<{ email?: string }>();
  const requestCode = useRequestPasswordReset();
  const reset = useResetPassword();
  const keyboardVisible = useKeyboardVisible();
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [email, setEmail] = useState(typeof params.email === 'string' ? params.email : '');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [touched, setTouched] = useState(false);

  const address = email.trim().toLowerCase();
  const errors = {
    email: !EMAIL_RE.test(address) ? t('reset.errors.email') : null,
    code: !CODE_RE.test(code) ? t('reset.errors.code') : null,
    password: password.length < 10 ? t('register.errors.password') : null,
  };

  const send = () => {
    setTouched(true);
    if (errors.email) return;
    reset.reset();
    requestCode.mutate(address, {
      onSuccess: () => {
        setTouched(false);
        setStep('code');
      },
    });
  };

  const submit = () => {
    setTouched(true);
    if (errors.code || errors.password) return;
    // On success the session starts and the root navigator leaves the auth screens.
    reset.mutate({ email: address, code, password });
  };

  const mailUnavailable = requestCode.isError && asApiError(requestCode.error).code === 'mail_unavailable';
  const supportUrl = mailUnavailable ? legalUrl('support') : null;
  const error = requestCode.isError ? (mailUnavailable ? t('errors.mailUnavailable') : errorMessage(requestCode.error)) : reset.isError ? errorMessage(reset.error) : null;

  return (
    <KeyboardScreen
      testID="reset-screen"
      backdrop={<GlowBackdrop height={0.5} intensity={0.8} />}
      header={<AuthTopBar />}
      footer={
        step === 'email' ? (
          <Button label={t('reset.send')} onPress={send} loading={requestCode.isPending} fullWidth testID="reset-send" />
        ) : (
          <>
            <Button label={t('reset.submit')} onPress={submit} loading={reset.isPending} fullWidth testID="reset-submit" />
            {keyboardVisible ? null : (
              <Button
                label={t('reset.changeEmail')}
                variant="ghost"
                onPress={() => {
                  requestCode.reset();
                  reset.reset();
                  setStep('email');
                }}
                fullWidth
                testID="reset-change-email"
              />
            )}
          </>
        )
      }
    >
      <View style={styles.hero}>
        <Text variant="display">{t('reset.title')}</Text>
        <Text variant="body" tone="muted" accessibilityLiveRegion="polite" testID="reset-subtitle">
          {step === 'email' ? t('reset.subtitle') : t('reset.sent', { email: address })}
        </Text>
      </View>
      <OfflineBanner />
      {step === 'email' ? (
        <EmailField email={email} setEmail={setEmail} submit={send} error={touched ? errors.email : null} />
      ) : (
        <CodeFields code={code} setCode={setCode} password={password} setPassword={setPassword} submit={submit} errors={touched ? errors : null} />
      )}
      {error ? (
        <Text variant="small" tone="danger" accessibilityRole="alert" testID="reset-error">
          {error}
        </Text>
      ) : null}
      {supportUrl ? <Button label={t('reset.support')} variant="secondary" size="sm" icon="external-link" onPress={() => void WebBrowser.openBrowserAsync(supportUrl)} testID="reset-support" /> : null}
      {step === 'code' ? (
        <Button label={t('reset.resend')} variant="ghost" size="sm" onPress={send} loading={requestCode.isPending} testID="reset-resend" />
      ) : null}
    </KeyboardScreen>
  );
}

function EmailField({ email, setEmail, submit, error }: { email: string; setEmail: (v: string) => void; submit: () => void; error: string | null }) {
  const { t } = useTranslation('auth');
  const { onFieldFocus } = useKeyboardScreen();
  return (
    <TextField
      label={t('reset.email')}
      value={email}
      onChangeText={setEmail}
      autoCapitalize="none"
      autoComplete="email"
      keyboardType="email-address"
      textContentType="username"
      returnKeyType="send"
      onSubmitEditing={submit}
      onFocus={onFieldFocus}
      error={error}
      testID="reset-email"
    />
  );
}

function CodeFields({
  code,
  setCode,
  password,
  setPassword,
  submit,
  errors,
}: {
  code: string;
  setCode: (v: string) => void;
  password: string;
  setPassword: (v: string) => void;
  submit: () => void;
  errors: { code: string | null; password: string | null } | null;
}) {
  const { t } = useTranslation('auth');
  const { onFieldFocus } = useKeyboardScreen();
  const passwordRef = useRef<TextInputInstance>(null);
  return (
    <>
      <TextField
        label={t('reset.code')}
        value={code}
        onChangeText={(v) => setCode(v.replace(/\D/g, '').slice(0, 6))}
        keyboardType="number-pad"
        autoComplete="one-time-code"
        textContentType="oneTimeCode"
        maxLength={6}
        returnKeyType="next"
        submitBehavior="submit"
        onSubmitEditing={() => passwordRef.current?.focus()}
        onFocus={onFieldFocus}
        error={errors?.code}
        testID="reset-code"
      />
      <TextField
        ref={passwordRef}
        label={t('reset.password')}
        value={password}
        onChangeText={setPassword}
        secureToggle
        autoComplete="new-password"
        textContentType="newPassword"
        returnKeyType="go"
        onSubmitEditing={submit}
        onFocus={onFieldFocus}
        hint={t('register.passwordHint')}
        error={errors?.password}
        testID="reset-password"
      />
    </>
  );
}

const styles = StyleSheet.create({
  hero: { gap: space.sm, paddingTop: space.md, paddingBottom: space.sm },
});
