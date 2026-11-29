import { useRouter } from 'expo-router';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { api } from '@/api/client';
import { apiUrlOverride, normalizeApiUrl, probeServer, resolveApiBaseUrl, setApiUrlOverride } from '@/api/config';
import { queryClient } from '@/api/queryClient';
import { Button, Text, TextField } from '@/components/ui';
import { space, useTheme } from '@/theme';

/**
 * Test builds only (EXPO_PUBLIC_SERVER_SWITCH=1): which DressIt server the app talks to. Changing it
 * signs out, because an account and its session belong to one server.
 */
export default function ServerScreen() {
  const { t } = useTranslation('auth');
  const { colors } = useTheme();
  const router = useRouter();
  const builtIn = resolveApiBaseUrl();
  const [value, setValue] = useState(apiUrlOverride() ?? builtIn);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const apply = async (url: string | null) => {
    await api.clearSession('logout');
    queryClient.clear();
    await setApiUrlOverride(url);
    router.back();
  };

  const save = async () => {
    const url = normalizeApiUrl(value);
    if (!url) {
      setError(t('server.invalid'));
      return;
    }
    setBusy(true);
    setError(null);
    const ok = await probeServer(url);
    setBusy(false);
    if (!ok) {
      setError(t('server.unreachable'));
      return;
    }
    await apply(url === builtIn ? null : url);
  };

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={[styles.fill, { backgroundColor: colors.background }]}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" testID="server-screen">
        <View style={{ gap: space.sm }}>
          <Text variant="title" accessibilityRole="header">
            {t('server.title')}
          </Text>
          <Text variant="body" tone="muted">
            {t('server.body')}
          </Text>
        </View>
        <TextField
          label={t('server.url')}
          value={value}
          onChangeText={setValue}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          textContentType="URL"
          returnKeyType="done"
          onSubmitEditing={save}
          error={error}
          testID="server-url"
        />
        <View style={{ gap: space.md }}>
          <Button label={t('server.save')} fullWidth loading={busy} onPress={save} testID="server-save" />
          <Button label={t('server.reset')} variant="ghost" fullWidth disabled={busy} onPress={() => apply(null)} testID="server-reset" />
        </View>
        <Text variant="caption" tone="muted">
          {t('server.builtIn', { url: builtIn })}
        </Text>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { padding: space.xxl, gap: space.xl },
});
