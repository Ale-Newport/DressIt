import type { PreferencesDto } from '@dressit/shared';
import * as Haptics from 'expo-haptics';
import { useCallback, useEffect, useRef, useState } from 'react';
import { BackHandler, Keyboard, ScrollView, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import Animated, { Easing, FadeInLeft, FadeInRight, FadeOutLeft, FadeOutRight } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { errorMessage } from '@/api/client';
import {
  isConsentGranted,
  useCompleteOnboarding,
  useConsents,
  useMe,
  usePreferences,
  useSetConsent,
  useUpdatePreferences,
} from '@/api/hooks/me';
import { AiConsentStep } from '@/components/onboarding/AiConsentStep';
import { type AiChoice, type ConsentUpdate, consentUpdates, declineUpdates, initialAiChoice, RECOMMENDED_AI_CHOICE } from '@/components/onboarding/aiConsents';
import { BrandPicker } from '@/components/onboarding/BrandPicker';
import { ColorPicker } from '@/components/onboarding/ColorPicker';
import { FinishStep } from '@/components/onboarding/FinishStep';
import { GlowBackdrop } from '@/components/onboarding/GlowBackdrop';
import { useKeyboardInsetStyle } from '@/components/onboarding/KeyboardScreen';
import { OccasionPicker } from '@/components/onboarding/OccasionPicker';
import { BudgetStep, ComfortStep, FitStep, SizesStep } from '@/components/onboarding/PreferenceSteps';
import { clearProgress, loadProgress, markDirty, pickDirty, saveProgress } from '@/components/onboarding/progress';
import { nextIndex, prevIndex, QUESTION_COUNT, type StepKey, stepIndex, STEPS } from '@/components/onboarding/steps';
import { StepProgress } from '@/components/onboarding/StepProgress';
import { StylePicker } from '@/components/onboarding/StylePicker';
import { AvatarSetup } from '@/components/profile/AvatarSetup';
import { CityPicker } from '@/components/profile/CityPicker';
import type { PrefsDraft } from '@/components/profile/PreferenceSections';
import { Button, IconButton, ListRow, OfflineBanner, Text, useToast } from '@/components/ui';
import { setAnalyticsConsent, track } from '@/lib/analytics';
import { space, useTheme } from '@/theme';

/** Steps without a "Saltar" in the top bar: the AI step has its own yes/no, the finish screen ends. */
const NO_TOP_SKIP: StepKey[] = ['ai', 'done'];

/**
 * Onboarding: short visual steps (photos, swatches, rulers, sliders) with slide/fade transitions.
 * Everything is optional. Answers are saved to the server when leaving each step, and the step +
 * answers are kept on the device, so closing the app resumes on the same screen. The AI step maps
 * to the consents the main features need, so they work without visiting Perfil.
 */
export default function OnboardingScreen() {
  const { t } = useTranslation('onboarding');
  const { colors, reduceMotion } = useTheme();
  const insets = useSafeAreaInsets();
  const keyboardPadding = useKeyboardInsetStyle();
  const toast = useToast();
  const me = useMe();
  const prefs = usePreferences();
  const consents = useConsents();
  const updatePrefs = useUpdatePreferences();
  const setConsent = useSetConsent();
  const complete = useCompleteOnboarding();
  const userId = me.data?.id;

  const [hydrated, setHydrated] = useState(false);
  const [index, setIndex] = useState(0);
  const [direction, setDirection] = useState<1 | -1>(1);
  const [draft, setDraft] = useState<PrefsDraft>({});
  const [dirty, setDirty] = useState<Array<keyof PreferencesDto>>([]);
  const [ai, setAi] = useState<AiChoice | null>(null);
  const [savingAi, setSavingAi] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const [shareUsage, setShareUsage] = useState<boolean | null>(null);

  const draftRef = useRef(draft);
  const dirtyRef = useRef(dirty);
  draftRef.current = draft;
  dirtyRef.current = dirty;
  const errorShown = useRef(false);
  const finished = useRef(false);

  useEffect(() => {
    track('onboarding_started');
  }, []);

  // Resume where the user left off (step + local answers).
  useEffect(() => {
    if (hydrated) return;
    if (!userId) {
      if (me.isError) setHydrated(true);
      return;
    }
    let alive = true;
    loadProgress(userId).then((saved) => {
      if (!alive) return;
      if (saved) {
        setIndex(stepIndex(saved.step));
        setDraft(saved.draft);
        setDirty(saved.dirty);
        setAi(saved.ai);
      }
      setHydrated(true);
    });
    return () => {
      alive = false;
    };
  }, [userId, hydrated, me.isError]);

  // Keep the progress on the device after every change.
  useEffect(() => {
    if (!hydrated || !userId || finished.current) return;
    void saveProgress(userId, { step: STEPS[index]!, draft, dirty, ai });
  }, [hydrated, userId, index, draft, dirty, ai]);

  const step = STEPS[index]!;
  const value: PrefsDraft = { ...(prefs.data ?? {}), ...draft };
  const aiChoice = ai ?? initialAiChoice(consents.data);

  const change = useCallback((patch: PrefsDraft) => {
    setDraft((d) => ({ ...d, ...patch }));
    setDirty((k) => markDirty(k, Object.keys(patch) as Array<keyof PreferencesDto>));
  }, []);

  /** Saves the answers not yet confirmed by the server (partial PUT). Never blocks navigation. */
  const flush = useCallback(async (): Promise<boolean> => {
    const keys = dirtyRef.current;
    if (!keys.length) return true;
    const patch = pickDirty(draftRef.current, keys);
    try {
      await updatePrefs.mutateAsync(patch);
      setDirty((cur) => cur.filter((k) => !keys.includes(k) || draftRef.current[k] !== patch[k]));
      return true;
    } catch {
      if (!errorShown.current) {
        errorShown.current = true;
        toast.show({ message: t('saveError'), tone: 'error' });
      }
      return false;
    }
  }, [updatePrefs, toast, t]);

  const go = useCallback(
    (to: number) => {
      Keyboard.dismiss();
      setDirection(to >= index ? 1 : -1);
      setIndex(to);
    },
    [index],
  );

  const next = () => {
    void flush();
    go(nextIndex(index));
  };
  const back = useCallback(() => go(prevIndex(index)), [go, index]);

  // Android back button: previous step instead of leaving the app.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (index === 0) return false;
      back();
      return true;
    });
    return () => sub.remove();
  }, [index, back]);

  useEffect(() => {
    if (step === 'done') Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
  }, [step]);

  const applyAi = async (updates: ConsentUpdate[]) => {
    setSavingAi(true);
    try {
      for (const u of updates) await setConsent.mutateAsync(u);
      go(nextIndex(index));
    } catch {
      toast.show({ message: t('steps.ai.error'), tone: 'error' });
    } finally {
      setSavingAi(false);
    }
  };

  const usageGranted = isConsentGranted(consents.data, 'analytics');
  const finish = async () => {
    setFinishing(true);
    await flush();
    // The one analytics question: off unless the user switches it on (Perfil can change it later).
    if (shareUsage !== null && shareUsage !== usageGranted) {
      try {
        await setConsent.mutateAsync({ kind: 'analytics', granted: shareUsage });
        await setAnalyticsConsent(shareUsage);
      } catch {
        // Not recorded: analytics stay off, the safe default.
      }
    }
    complete.mutate(undefined, {
      // On success `me.onboardingCompleted` flips and the root navigator shows the app.
      onSuccess: () => {
        track('onboarding_completed');
        finished.current = true;
        if (userId) void clearProgress(userId);
      },
      onError: (e) => {
        setFinishing(false);
        toast.show({ message: errorMessage(e), tone: 'error' });
      },
    });
  };

  if (!hydrated) {
    return (
      <View style={[styles.fill, { backgroundColor: colors.background }]} testID="onboarding-screen">
        <GlowBackdrop height={0.45} intensity={0.7} />
      </View>
    );
  }

  const isDone = step === 'done';
  const name = me.data?.displayName?.split(' ')[0];
  const entering = reduceMotion ? undefined : (direction > 0 ? FadeInRight : FadeInLeft).duration(300).easing(Easing.out(Easing.cubic));
  const exiting = reduceMotion ? undefined : (direction > 0 ? FadeOutLeft : FadeOutRight).duration(180);

  const summary = [
    value.preferredStyles?.length ? t('steps.done.summaryStyles', { count: value.preferredStyles.length }) : null,
    value.favoriteColors?.length ? t('steps.done.summaryColors', { count: value.favoriteColors.length }) : null,
    value.sizes && Object.values(value.sizes).some(Boolean) ? t('steps.done.summarySizes') : null,
    value.favoriteBrands?.length ? t('steps.done.summaryBrands', { count: value.favoriteBrands.length }) : null,
    me.data?.location?.name ?? null,
    isConsentGranted(consents.data, 'photo_processing') ? t('steps.done.summaryAi') : null,
  ].filter((x): x is string => !!x);

  const body = (() => {
    switch (step) {
      case 'styles':
        return <StylePicker value={value.preferredStyles ?? []} onChange={(v) => change({ preferredStyles: v })} />;
      case 'colors':
        return (
          <ColorPicker
            favorite={value.favoriteColors ?? []}
            avoided={value.avoidedColors ?? []}
            onChange={change}
            labels={{ favorite: t('steps.colors.favorite'), avoided: t('steps.colors.avoided'), liked: t('steps.colors.liked'), disliked: t('steps.colors.disliked') }}
          />
        );
      case 'fit':
        return <FitStep value={value} onChange={change} />;
      case 'sizes':
        return <SizesStep value={value} onChange={change} />;
      case 'brands':
        return (
          <BrandPicker
            value={value.favoriteBrands ?? []}
            onChange={(v) => change({ favoriteBrands: v })}
            labels={{ search: t('steps.brands.search'), add: (n) => t('steps.brands.add', { name: n }), none: t('steps.brands.none') }}
          />
        );
      case 'budget':
        return <BudgetStep value={value} onChange={change} />;
      case 'occasions':
        return <OccasionPicker value={value.usualContexts ?? []} onChange={(v) => change({ usualContexts: v })} />;
      case 'comfort':
        return <ComfortStep value={value} onChange={change} />;
      case 'city':
        return <CityPicker currentName={me.data?.location?.name ?? null} onSaved={() => Keyboard.dismiss()} />;
      case 'ai':
        return <AiConsentStep choice={aiChoice} onChange={setAi} />;
      case 'avatar':
        return (
          <View style={{ gap: space.lg }}>
            {consents.data && !isConsentGranted(consents.data, 'ai_image_generation') ? (
              <Text variant="small" tone="warning">
                {t('steps.avatar.needsGeneration')}
              </Text>
            ) : null}
            <AvatarSetup compact />
          </View>
        );
      case 'done':
        return (
          <>
            <FinishStep
              title={name ? t('steps.done.titleName', { name }) : t('steps.done.title')}
              body={t('steps.done.body')}
              styles={value.preferredStyles ?? []}
              summary={summary}
              later={t('steps.done.later')}
            />
            <ListRow
              title={t('steps.done.analyticsTitle')}
              subtitle={t('steps.done.analyticsBody')}
              switchValue={shareUsage ?? usageGranted}
              onSwitchChange={setShareUsage}
              testID="onboarding-analytics"
            />
          </>
        );
    }
  })();

  const anyAi = Object.values(aiChoice).some(Boolean);
  const footer =
    step === 'ai' ? (
      <>
        <Button
          label={anyAi ? t('steps.ai.accept') : t('steps.ai.acceptRecommended')}
          onPress={() => applyAi(consentUpdates(anyAi ? aiChoice : RECOMMENDED_AI_CHOICE, consents.data))}
          loading={savingAi}
          fullWidth
          testID="onboarding-ai-accept"
        />
        <Button label={t('steps.ai.decline')} variant="ghost" onPress={() => applyAi(declineUpdates(consents.data))} disabled={savingAi} fullWidth testID="onboarding-skip" />
      </>
    ) : isDone ? (
      <Button label={t('steps.done.enter')} iconRight="arrow-right" onPress={finish} loading={finishing || complete.isPending} fullWidth testID="onboarding-finish" />
    ) : (
      <Button label={t('next')} iconRight="arrow-right" onPress={next} fullWidth testID="onboarding-next" />
    );

  return (
    <View style={[styles.fill, { backgroundColor: colors.background }]} testID="onboarding-screen">
      <GlowBackdrop height={isDone ? 0.8 : 0.45} intensity={isDone ? 1 : 0.7} />
      <Animated.View style={[styles.fill, { paddingTop: insets.top }, keyboardPadding]}>
        <View style={styles.topBar}>
          {index > 0 && !isDone ? (
            <IconButton icon="chevron-left" label={t('back')} onPress={back} testID="onboarding-back" />
          ) : (
            <View style={styles.side} />
          )}
          {isDone ? (
            <View style={styles.fill} />
          ) : (
            <StepProgress index={index} total={QUESTION_COUNT} label={t('progress', { current: index + 1, total: QUESTION_COUNT })} testID="onboarding-progress" />
          )}
          {NO_TOP_SKIP.includes(step) ? (
            <View style={styles.side} />
          ) : (
            <Button label={t('skip')} variant="ghost" size="sm" onPress={next} testID="onboarding-skip" />
          )}
        </View>

        <View style={styles.fill}>
          <Animated.View key={step} entering={entering} exiting={exiting} style={StyleSheet.absoluteFill}>
            <ScrollView
              contentContainerStyle={styles.content}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              showsVerticalScrollIndicator={false}
              testID={`onboarding-scroll-${step}`}
            >
              <OfflineBanner />
              {isDone ? null : (
                <View style={styles.header}>
                  {index === 0 ? (
                    <Text variant="overline" tone="muted">
                      {name ? t('hello', { name }) : t('helloAnon')}
                    </Text>
                  ) : null}
                  <Text variant="title" testID={`onboarding-step-${step}`}>
                    {t(`steps.${step}.title`)}
                  </Text>
                  <Text variant="body" tone="muted">
                    {t(`steps.${step}.body`)}
                  </Text>
                  {index === 0 ? (
                    <Text variant="small" tone="subtle">
                      {t('laterHint')}
                    </Text>
                  ) : null}
                </View>
              )}
              {body}
            </ScrollView>
          </Animated.View>
        </View>

        <View style={styles.footer}>{footer}</View>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  topBar: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.md, minHeight: 52 },
  side: { width: 44 },
  header: { gap: space.sm },
  content: { paddingHorizontal: space.xxl, paddingTop: space.md, paddingBottom: space.xxxl, gap: space.xl },
  footer: { paddingHorizontal: space.xxl, paddingTop: space.md, gap: space.xs },
});
