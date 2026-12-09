import type { PlanStatusDto, PremiumFeature } from '@dressit/shared';
import { useQueryClient } from '@tanstack/react-query';
import { createContext, type ReactNode, useCallback, useContext, useMemo, useState } from 'react';
import { View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { refreshPlanUntilPremium, usePlan } from '@/api/hooks/me';
import { qk } from '@/api/keys';
import { Button, Sheet, Text, useToast } from '@/components/ui';
import { planBlockOf } from '@/lib/premium';
import { presentPaywall, PURCHASES_ENABLED } from '@/lib/purchases';
import { useSession } from '@/state/session';
import { space } from '@/theme';

interface PremiumGate {
  /** True when the server's plan opens the feature (or has not loaded: the server decides); otherwise opens the paywall. */
  allow(feature: PremiumFeature, source: string): boolean;
  /** True when `err` is the server's 402 premium_required / 429 quota_exceeded, now shown as the paywall or the limit sheet. */
  handleError(err: unknown, source: string): boolean;
  /** RevenueCat's paywall, or the honest "coming soon" when there is nothing to sell yet. */
  openPaywall(source: string): Promise<void>;
}

const PremiumContext = createContext<PremiumGate>({ allow: () => true, handleError: () => false, openPaywall: async () => {} });

export const usePremiumGate = () => useContext(PremiumContext);

type Notice = { title: string; message: string; upgrade: boolean; source: string };

export function PremiumProvider({ children }: { children: ReactNode }) {
  const { t } = useTranslation('profile');
  const qc = useQueryClient();
  const toast = useToast();
  const { status } = useSession();
  const plan = usePlan(status === 'signedIn');
  const [notice, setNotice] = useState<Notice | null>(null);

  const openPaywall = useCallback(
    async (source: string) => {
      const outcome = await presentPaywall(source);
      if (outcome === 'unavailable') setNotice({ title: t('premium.lockedTitle'), message: t('premium.soon'), upgrade: false, source });
      if (outcome !== 'purchased' && outcome !== 'restored') return;
      await refreshPlanUntilPremium(qc);
      const premium = qc.getQueryData<PlanStatusDto>(qk.plan)?.plan === 'premium';
      toast.show({ message: t(premium ? 'premium.welcome' : 'premium.pending'), tone: premium ? 'success' : 'neutral' });
    },
    [qc, t, toast],
  );

  const value = useMemo<PremiumGate>(
    () => ({
      allow(feature, source) {
        if (plan.data?.features[feature] !== false) return true;
        void openPaywall(source);
        return false;
      },
      handleError(err, source) {
        const block = planBlockOf(err);
        if (!block) return false;
        void qc.invalidateQueries({ queryKey: qk.plan });
        if (block.kind === 'premium') void openPaywall(source);
        else setNotice({ title: t('premium.limitTitle'), message: block.message, upgrade: plan.data?.plan !== 'premium' && PURCHASES_ENABLED, source });
        return true;
      },
      openPaywall,
    }),
    [plan.data, openPaywall, qc, t],
  );

  return (
    <PremiumContext.Provider value={value}>
      {children}
      <Sheet visible={!!notice} onClose={() => setNotice(null)} title={notice?.title} testID="premium-sheet">
        <View style={{ gap: space.lg }}>
          <Text variant="body">{notice?.message}</Text>
          {notice?.upgrade ? (
            <Button
              label={t('premium.upgrade')}
              icon="star"
              fullWidth
              onPress={() => {
                const source = notice.source;
                setNotice(null);
                // iOS cannot present the paywall while this sheet is still animating away.
                setTimeout(() => void openPaywall(source), 450);
              }}
              testID="premium-sheet-upgrade"
            />
          ) : null}
          <Button label={t('premium.close')} variant="ghost" fullWidth onPress={() => setNotice(null)} />
        </View>
      </Sheet>
    </PremiumContext.Provider>
  );
}
