import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { errorMessage } from '@/api/client';
import { exchangeResetCode, SUPABASE_AUTH, useSetNewPassword } from '@/api/hooks/auth';
import { GlowBackdrop } from '@/components/onboarding/GlowBackdrop';
import { KeyboardScreen } from '@/components/onboarding/KeyboardScreen';
import { Button, Text, TextField } from '@/components/ui';
import { space } from '@/theme';

/**
 * `dressit://auth/reset?code=…`, the link of Supabase's reset-password email: the one-time code becomes
 * a recovery session, the user picks a new password and enters the app with it. Outside the auth
 * guards, so it opens whether or not someone is signed in on this device.
 */
export default function ResetPasswordScreen() {
  const { t } = useTranslation('auth');
  const router = useRouter();
  const { code } = useLocalSearchParams<{ code?: string }>();
  const save = useSetNewPassword();
  const [state, setState] = useState<'checking' | 'ready' | 'invalid'>('checking');
  const [linkError, setLinkError] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [touched, setTouched] = useState(false);
  const exchanged = useRef(false);

  useEffect(() => {
    if (exchanged.current) return; // a code works only once
    exchanged.current = true;
    if (!SUPABASE_AUTH || !code) {
      setState('invalid');
      return;
    }
    exchangeResetCode(code).then(
      () => setState('ready'),
      (e) => {
        setLinkError(errorMessage(e));
        setState('invalid');
      },
    );
  }, [code]);

  const tooShort = password.length < 10;
  const submit = () => {
    setTouched(true);
    if (tooShort) return;
    save.mutate(password, { onSuccess: () => router.replace('/') });
  };

  if (state !== 'ready') {
    return (
      <KeyboardScreen
        testID="reset-screen"
        backdrop={<GlowBackdrop height={0.5} intensity={0.8} />}
        footer={state === 'invalid' ? <Button label={t('reset.back')} onPress={() => router.replace('/')} fullWidth testID="reset-back" /> : null}
      >
        <View style={styles.hero}>
          <Text variant="display">{t('reset.title')}</Text>
          <Text variant="body" tone="muted" accessibilityLiveRegion="polite">
            {state === 'checking' ? t('reset.checking') : (linkError ?? t('reset.invalidLink'))}
          </Text>
        </View>
      </KeyboardScreen>
    );
  }

  return (
    <KeyboardScreen
      testID="reset-screen"
      backdrop={<GlowBackdrop height={0.5} intensity={0.8} />}
      footer={
        <>
          {save.isError ? (
            <Text variant="small" tone="danger" accessibilityRole="alert">
              {errorMessage(save.error)}
            </Text>
          ) : null}
          <Button label={t('reset.submit')} onPress={submit} loading={save.isPending} fullWidth testID="reset-submit" />
        </>
      }
    >
      <View style={styles.hero}>
        <Text variant="display">{t('reset.title')}</Text>
        <Text variant="body" tone="muted">
          {t('reset.subtitle')}
        </Text>
      </View>
      <TextField
        label={t('reset.password')}
        value={password}
        onChangeText={setPassword}
        secureToggle
        autoComplete="new-password"
        textContentType="newPassword"
        returnKeyType="done"
        onSubmitEditing={submit}
        hint={t('register.passwordHint')}
        error={touched && tooShort ? t('register.errors.password') : null}
        testID="reset-password"
      />
    </KeyboardScreen>
  );
}

const styles = StyleSheet.create({
  hero: { gap: space.sm, paddingTop: space.xxl, paddingBottom: space.sm },
});
