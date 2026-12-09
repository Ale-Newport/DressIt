import { useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import { Pressable, StyleSheet, type TextInputInstance, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { errorMessage } from '@/api/client';
import { useRegister } from '@/api/hooks/auth';
import { AuthTopBar } from '@/components/onboarding/AuthTopBar';
import { LegalLinks } from '@/components/legal/LegalLinks';
import { GlowBackdrop } from '@/components/onboarding/GlowBackdrop';
import { KeyboardScreen, useKeyboardScreen, useKeyboardVisible } from '@/components/onboarding/KeyboardScreen';
import { Button, Icon, OfflineBanner, Sheet, Text, TextField } from '@/components/ui';
import { useFormDraft } from '@/lib/drafts';
import { radius, space, useTheme } from '@/theme';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function RegisterScreen() {
  const { t } = useTranslation('auth');
  const { colors } = useTheme();
  const router = useRouter();
  const register = useRegister();
  const keyboardVisible = useKeyboardVisible();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [accepted, setAccepted] = useState(false);
  const [showTerms, setShowTerms] = useState(false);
  const [touched, setTouched] = useState(false);
  const [confirmEmail, setConfirmEmail] = useState<string | null>(null);
  // Name and email survive leaving the app mid-sign-up; the password and the terms never do.
  const draft = useFormDraft('register', { name, email }, (d) => {
    if (d.name) setName(d.name);
    if (d.email) setEmail(d.email);
  });

  const errors = {
    name: !name.trim() ? t('register.errors.name') : null,
    email: !EMAIL_RE.test(email.trim()) ? t('register.errors.email') : null,
    password: password.length < 10 ? t('register.errors.password') : null,
    terms: !accepted ? t('register.errors.terms') : null,
  };
  const valid = !errors.name && !errors.email && !errors.password && !errors.terms;

  const submit = () => {
    setTouched(true);
    if (!valid) return;
    const address = email.trim().toLowerCase();
    register.mutate(
      { displayName: name.trim(), email: address, password, acceptTerms: true },
      {
        onSuccess: (r) => {
          draft.clear();
          if (r.confirmEmail) setConfirmEmail(address);
        },
      },
    );
  };

  if (confirmEmail) {
    return (
      <KeyboardScreen
        testID="register-confirm-email"
        backdrop={<GlowBackdrop height={0.5} intensity={0.8} />}
        header={<AuthTopBar />}
        footer={<Button label={t('confirmEmail.login')} onPress={() => router.replace('/login')} fullWidth testID="register-confirm-login" />}
      >
        <View style={styles.hero}>
          <Text variant="display">{t('confirmEmail.title')}</Text>
          <Text variant="body" tone="muted">
            {t('confirmEmail.body', { email: confirmEmail })}
          </Text>
        </View>
      </KeyboardScreen>
    );
  }

  return (
    <>
      <KeyboardScreen
        testID="register-screen"
        scrollTestID="register-scroll"
        backdrop={<GlowBackdrop height={0.5} intensity={0.8} />}
        header={<AuthTopBar />}
        footer={
          <>
            {register.isError ? (
              <Text variant="small" tone="danger" accessibilityRole="alert" testID="register-error">
                {errorMessage(register.error)}
              </Text>
            ) : null}
            <Button label={t('register.submit')} onPress={submit} loading={register.isPending} fullWidth testID="register-submit" />
            {keyboardVisible ? null : <Button label={t('register.haveAccount')} variant="ghost" onPress={() => router.replace('/login')} fullWidth testID="register-to-login" />}
          </>
        }
      >
        <RegisterFields
          name={name}
          setName={setName}
          email={email}
          setEmail={setEmail}
          password={password}
          setPassword={setPassword}
          errors={touched ? errors : null}
          submit={submit}
        />
        <View style={styles.termsRow}>
          <Pressable
            onPress={() => setAccepted((a) => !a)}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: accepted }}
            accessibilityLabel={t('register.terms')}
            testID="register-terms"
            hitSlop={8}
            style={styles.checkRow}
          >
            <View style={[styles.checkbox, { borderColor: colors.ink, backgroundColor: accepted ? colors.ink : 'transparent' }]}>
              {accepted ? <Icon name="check" size={14} color={colors.inkInverse} /> : null}
            </View>
            <Text variant="small" style={{ flex: 1 }}>
              {t('register.terms')}
            </Text>
          </Pressable>
          <Pressable onPress={() => setShowTerms(true)} accessibilityRole="button" hitSlop={8} testID="register-terms-read" style={styles.termsLink}>
            <Text variant="smallStrong" style={{ textDecorationLine: 'underline' }}>
              {t('register.termsLink')}
            </Text>
          </Pressable>
        </View>
        <LegalLinks align="flex-start" testID="register-legal" />
        {touched && errors.terms ? (
          <Text variant="small" tone="danger">
            {errors.terms}
          </Text>
        ) : null}
      </KeyboardScreen>

      <Sheet visible={showTerms} onClose={() => setShowTerms(false)} title={t('register.termsSheet.title')} testID="terms-sheet">
        <Text variant="body" tone="muted">
          {t('register.termsSheet.intro')}
        </Text>
        {(t('register.termsSheet.items', { returnObjects: true }) as string[]).map((item, i) => (
          <View key={i} style={styles.bullet}>
            <View style={[styles.dot, { backgroundColor: colors.ink }]} />
            <Text variant="body" style={{ flex: 1 }}>
              {item}
            </Text>
          </View>
        ))}
        <LegalLinks align="flex-start" testID="terms-sheet-links" />
        <Button
          label={t('register.terms')}
          onPress={() => {
            setAccepted(true);
            setShowTerms(false);
          }}
          fullWidth
        />
      </Sheet>
    </>
  );
}

interface FieldsProps {
  name: string;
  setName: (v: string) => void;
  email: string;
  setEmail: (v: string) => void;
  password: string;
  setPassword: (v: string) => void;
  errors: { name: string | null; email: string | null; password: string | null } | null;
  submit: () => void;
}

function RegisterFields({ name, setName, email, setEmail, password, setPassword, errors, submit }: FieldsProps) {
  const { t } = useTranslation('auth');
  const { onFieldFocus } = useKeyboardScreen();
  const emailRef = useRef<TextInputInstance>(null);
  const passwordRef = useRef<TextInputInstance>(null);
  return (
    <>
      <View style={styles.hero}>
        <Text variant="display">{t('register.title')}</Text>
        <Text variant="body" tone="muted">
          {t('register.subtitle')}
        </Text>
      </View>
      <OfflineBanner />
      <TextField
        label={t('register.name')}
        placeholder={t('register.namePlaceholder')}
        value={name}
        onChangeText={setName}
        autoComplete="name"
        textContentType="givenName"
        returnKeyType="next"
        submitBehavior="submit"
        onSubmitEditing={() => emailRef.current?.focus()}
        onFocus={onFieldFocus}
        error={errors?.name}
        testID="register-name"
      />
      <TextField
        ref={emailRef}
        label={t('register.email')}
        value={email}
        onChangeText={setEmail}
        autoCapitalize="none"
        autoComplete="email"
        keyboardType="email-address"
        textContentType="emailAddress"
        returnKeyType="next"
        submitBehavior="submit"
        onSubmitEditing={() => passwordRef.current?.focus()}
        onFocus={onFieldFocus}
        error={errors?.email}
        testID="register-email"
      />
      <TextField
        ref={passwordRef}
        label={t('register.password')}
        value={password}
        onChangeText={setPassword}
        secureToggle
        autoComplete="new-password"
        textContentType="newPassword"
        returnKeyType="done"
        onSubmitEditing={submit}
        onFocus={onFieldFocus}
        hint={t('register.passwordHint')}
        error={errors?.password}
        testID="register-password"
      />
    </>
  );
}

const styles = StyleSheet.create({
  hero: { gap: space.sm, paddingTop: space.md, paddingBottom: space.sm },
  termsRow: { gap: space.xs },
  checkRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 44 },
  checkbox: { width: 22, height: 22, borderRadius: radius.xs, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  termsLink: { paddingLeft: 22 + space.md, minHeight: 32, justifyContent: 'center' },
  bullet: { flexDirection: 'row', gap: space.sm, alignItems: 'flex-start' },
  dot: { width: 5, height: 5, borderRadius: 3, marginTop: 10 },
});
