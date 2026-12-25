import type { StudioPhotoQuality } from '@dressit/shared';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { errorMessage } from '@/api/client';
import { useCatalogPhotoStatus } from '@/api/hooks/catalog-photo';
import { useMe, usePlan, usePreferences, useRestartOnboarding, useUpdatePreferences } from '@/api/hooks/me';
import {
  Badge,
  Card,
  Divider,
  ErrorState,
  ListRow,
  OfflineBanner,
  Screen,
  SegmentedControl,
  Skeleton,
  SkeletonGroup,
  Text,
  useToast,
} from '@/components/ui';
import { usePremiumGate } from '@/state/premium';
import { confirmAction } from '@/lib/dialogs';
import { useSession } from '@/state/session';
import { space, type ThemePreference, useTheme } from '@/theme';

export default function PerfilScreen() {
  const { t } = useTranslation('profile');
  const { t: tc } = useTranslation();
  const router = useRouter();
  const me = useMe();
  const plan = usePlan();
  const { signOut } = useSession();
  const { preference, setPreference } = useTheme();
  const [loggingOut, setLoggingOut] = useState(false);
  const restart = useRestartOnboarding();
  const toast = useToast();
  const gate = usePremiumGate();
  // The max-quality studio photo (Qwen-Image-Edit) only exists on servers that host it.
  const photoStatus = useCatalogPhotoStatus();
  const maxQuality = photoStatus.data?.maxQuality;
  const prefs = usePreferences(!!maxQuality?.configured);
  const updatePrefs = useUpdatePreferences();
  const quality: StudioPhotoQuality = prefs.data?.studioPhotoQuality ?? 'standard';
  // What the control shows: the choice being saved, or the saved one.
  const shownQuality = (updatePrefs.isPending && updatePrefs.variables?.studioPhotoQuality) || quality;
  const setQuality = (v: StudioPhotoQuality) => {
    if (v === shownQuality) return;
    if (v === 'max' && !gate.allow('maxQualityPhoto', 'photo_quality')) return;
    updatePrefs.mutate({ studioPhotoQuality: v }, { onError: (e) => gate.handleError(e, 'photo_quality') || toast.show({ message: errorMessage(e), tone: 'error' }) });
  };

  return (
    <Screen testID="perfil-screen" refreshing={me.isRefetching} onRefresh={() => me.refetch()}>
      <OfflineBanner />
      {me.data ? (
        <Card tone="sunken" testID="perfil-user">
          <Text variant="heading">{me.data.displayName}</Text>
          <Text variant="small" tone="muted">
            {me.data.email}
          </Text>
          <View style={styles.badges}>
            <Badge label={t(`plan.${me.data.plan}`)} tone={me.data.plan === 'premium' ? 'accent' : 'neutral'} />
            {me.data.location ? <Badge label={me.data.location.name} icon="map-pin" /> : null}
          </View>
        </Card>
      ) : me.isError ? (
        <ErrorState error={me.error} onRetry={() => me.refetch()} compact />
      ) : (
        <SkeletonGroup>
          <Skeleton height={88} radius={18} />
        </SkeletonGroup>
      )}

      <View>
        <Text variant="overline" tone="muted">
          {t('sections.style')}
        </Text>
        <ListRow icon="sliders" title={t('rows.preferences')} subtitle={t('rows.preferencesSub')} onPress={() => router.push('/profile/preferences')} testID="perfil-preferences" />
        <Divider inset={48} />
        <ListRow icon="activity" title={t('rows.styleProfile')} subtitle={t('rows.styleProfileSub')} onPress={() => router.push('/profile/style-profile')} />
        <Divider inset={48} />
        <ListRow icon="user" title={t('rows.avatar')} subtitle={t('rows.avatarSub')} onPress={() => router.push('/profile/avatar')} testID="perfil-avatar" />
        <Divider inset={48} />
        <ListRow icon="map-pin" title={t('rows.city')} value={me.data ? (me.data.location?.name ?? t('rows.cityEmpty')) : null} onPress={() => router.push('/profile/location')} testID="perfil-city" />
        <Divider inset={48} />
        <ListRow icon="calendar" title={t('rows.calendar')} subtitle={t('rows.calendarSub')} onPress={() => router.push('/profile/calendar')} />
        <Divider inset={48} />
        <ListRow icon="shopping-bag" title={t('rows.integrations')} subtitle={t('rows.integrationsSub')} onPress={() => router.push('/shop/retailers')} />
      </View>

      <View>
        <Text variant="overline" tone="muted">
          {t('sections.account')}
        </Text>
        <ListRow icon="star" title={t('rows.premium')} value={plan.data ? t(`plan.${plan.data.plan}`) : null} onPress={() => router.push('/profile/premium')} testID="perfil-premium" />
        <Divider inset={48} />
        <ListRow icon="check-square" title={t('rows.consents')} onPress={() => router.push('/profile/consents')} testID="perfil-consents" />
        <Divider inset={48} />
        <ListRow icon="shield" title={t('rows.privacy')} subtitle={t('rows.privacySub')} onPress={() => router.push('/profile/privacy')} testID="perfil-privacy" />
      </View>

      <View style={{ gap: space.sm }}>
        <Text variant="overline" tone="muted">
          {t('sections.app')}
        </Text>
        <Text variant="body">{t('rows.appearance')}</Text>
        <SegmentedControl<ThemePreference>
          accessibilityLabel={t('rows.appearance')}
          value={preference}
          onChange={setPreference}
          segments={[
            { id: 'system', label: t('appearance.system') },
            { id: 'light', label: t('appearance.light') },
            { id: 'dark', label: t('appearance.dark') },
          ]}
        />
        {maxQuality?.configured && prefs.data ? (
          <View style={{ gap: space.xs }} testID="perfil-photo-quality">
            <Text variant="body">{t('rows.photoQuality')}</Text>
            <SegmentedControl<StudioPhotoQuality>
              accessibilityLabel={t('rows.photoQuality')}
              value={shownQuality}
              onChange={setQuality}
              segments={[
                { id: 'standard', label: t('photoQuality.standard'), testID: 'perfil-photo-quality-standard' },
                { id: 'max', label: t('photoQuality.max'), testID: 'perfil-photo-quality-max' },
              ]}
            />
            <Text variant="caption" tone="muted">
              {t('photoQuality.hint', { minutes: maxQuality.minutes })}
            </Text>
            {!maxQuality.available ? (
              <Text variant="caption" tone="warning" testID="perfil-photo-quality-unavailable">
                {t('photoQuality.unavailable')}
              </Text>
            ) : null}
          </View>
        ) : null}
        <ListRow
          icon="play-circle"
          title={t('rows.replayOnboarding')}
          subtitle={t('rows.replayOnboardingSub')}
          onPress={restart.isPending ? undefined : () => restart.mutate(undefined, { onError: (e) => toast.show({ message: errorMessage(e), tone: 'error' }) })}
          testID="perfil-replay-onboarding"
        />
        <Divider inset={48} />
        <ListRow icon="info" title={t('rows.about')} onPress={() => router.push('/profile/about')} />
        <Divider inset={48} />
        <ListRow
          icon="log-out"
          title={t('rows.logout')}
          destructive
          // While signing out the row is inert (as the old dialog's spinner was).
          onPress={
            loggingOut
              ? undefined
              : () =>
                  confirmAction({
                    title: t('logoutConfirm.title'),
                    message: t('logoutConfirm.message'),
                    confirmLabel: t('logoutConfirm.confirm'),
                    destructive: true,
                    onConfirm: async () => {
                      setLoggingOut(true);
                      try {
                        await signOut();
                      } finally {
                        setLoggingOut(false);
                      }
                    },
                  })
          }
          testID="perfil-logout"
        />
      </View>

      <Text variant="caption" tone="subtle">
        {tc('demoNotice')}
      </Text>

    </Screen>
  );
}

const styles = StyleSheet.create({
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginTop: space.sm },
});
