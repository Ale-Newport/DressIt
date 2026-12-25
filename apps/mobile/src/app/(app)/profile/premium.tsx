import { PREMIUM_FEATURES } from '@dressit/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { useCatalogPhotoStatus } from '@/api/hooks/catalog-photo';
import { refreshPlanUntilPremium, usePlan } from '@/api/hooks/me';
import { LegalLinks } from '@/components/legal/LegalLinks';
import { Badge, Button, Card, ErrorState, Icon, OfflineBanner, ProgressBar, Screen, Skeleton, Text, useToast } from '@/components/ui';
import { formatLongDate } from '@/lib/format';
import { manageSubscriptions, paywallAvailable, PURCHASES_ENABLED, restorePurchases } from '@/lib/purchases';
import { usePremiumGate } from '@/state/premium';
import { space, useTheme } from '@/theme';

/** Perfil → DressIt Premium: the plan, this month's usage and renewal exactly as the server reports them. */
export default function PremiumScreen() {
  const { t } = useTranslation('profile');
  const { colors } = useTheme();
  const qc = useQueryClient();
  const toast = useToast();
  const gate = usePremiumGate();
  const plan = usePlan();
  // Max-quality photos exist only on servers that host that model (not in the cloud today): list the
  // feature only where the server says it is configured, so Premium never promises what it cannot do.
  const photoStatus = useCatalogPhotoStatus();
  const features = PREMIUM_FEATURES.filter((f) => f !== 'maxQualityPhoto' || !!photoStatus.data?.maxQuality?.configured);
  const [canBuy, setCanBuy] = useState<boolean | null>(null);
  const [restoring, setRestoring] = useState(false);

  useEffect(() => {
    void paywallAvailable().then(setCanBuy);
  }, []);

  const restore = async () => {
    setRestoring(true);
    try {
      await restorePurchases();
      await refreshPlanUntilPremium(qc);
      toast.show({ message: t('premium.restored'), tone: 'success' });
    } catch {
      toast.show({ message: t('premium.restoreError'), tone: 'error' });
    } finally {
      setRestoring(false);
    }
  };

  const p = plan.data;
  const premium = p?.plan === 'premium';

  return (
    <Screen testID="premium-screen" refreshing={plan.isRefetching} onRefresh={() => plan.refetch()}>
      <OfflineBanner />
      {p ? (
        <Card tone="sunken" testID="premium-plan">
          <Badge label={t(`plan.${p.plan}`)} tone={premium ? 'accent' : 'neutral'} icon={premium ? 'star' : undefined} />
          {p.premiumUntil ? (
            <Text variant="small" tone="muted" style={{ marginTop: space.sm }}>
              {t(p.willRenew === false ? 'premium.ends' : 'premium.renews', { date: formatLongDate(p.premiumUntil.slice(0, 10)) })}
            </Text>
          ) : null}
        </Card>
      ) : plan.isError ? (
        <ErrorState error={plan.error} onRetry={() => plan.refetch()} compact />
      ) : (
        <Skeleton height={72} radius={18} />
      )}

      {p ? (
        <View style={{ gap: space.md }} testID="premium-usage">
          <Text variant="overline" tone="muted">
            {t('premium.usageTitle')}
          </Text>
          {(['studioPhoto', 'tryOn'] as const).map((k) => (
            <View key={k} style={{ gap: space.xs }}>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: space.sm }}>
                <Text variant="body">{t(`premium.usage.${k}`)}</Text>
                <Text variant="body" tone="muted">
                  {t('premium.usageValue', { used: p.usage[k].used, limit: p.usage[k].limit })}
                </Text>
              </View>
              <ProgressBar value={p.usage[k].limit > 0 ? Math.min(1, p.usage[k].used / p.usage[k].limit) : 1} />
            </View>
          ))}
        </View>
      ) : null}

      <View style={{ gap: space.sm }}>
        <Text variant="overline" tone="muted">
          {t('premium.featuresTitle')}
        </Text>
        {features.map((f) => (
          <View key={f} style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
            <Icon name={p?.features[f] ? 'check-circle' : 'circle'} size={18} color={p?.features[f] ? colors.accent : colors.inkSubtle} />
            <Text variant="body" style={{ flex: 1 }}>
              {t(`premium.features.${f}`)}
            </Text>
          </View>
        ))}
      </View>

      <View style={{ gap: space.sm }}>
        {!premium && canBuy ? <Button label={t('premium.upgrade')} icon="star" fullWidth onPress={() => gate.openPaywall('profile')} testID="premium-upgrade" /> : null}
        {!premium && canBuy === false ? (
          <Text variant="body" tone="muted" testID="premium-soon">
            {t('premium.soon')}
          </Text>
        ) : null}
        {PURCHASES_ENABLED ? <Button label={t('premium.restore')} variant="secondary" fullWidth loading={restoring} onPress={restore} testID="premium-restore" /> : null}
        <Button label={t('premium.manage')} variant="ghost" fullWidth onPress={() => void manageSubscriptions()} testID="premium-manage" />
        <LegalLinks pages={['terms', 'privacy', 'subscriptions']} testID="premium-legal" />
      </View>
    </Screen>
  );
}
