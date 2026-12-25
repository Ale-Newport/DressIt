import type { FeedbackRequest, GarmentDto, GarmentStatus, OutfitDto, RecommendationRequest } from '@dressit/shared';
import { Stack, useRouter } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { ApiError, errorMessage } from '@/api/client';
import { useChangeGarmentStatus, useHome, useOutfitFeedback, useRecommendations, useWearOutfit } from '@/api/hooks';
import {
  type AdjustmentKey,
  ADJUSTMENT_KEYS,
  type Adjustments,
  compactAdjustments,
  isAdjustmentActive,
  MoreOptionsSheet,
  toggleAdjustment,
} from '@/components/home/MoreOptionsSheet';
import { AssistantEntry, PendingReviewsBanner, TodayPlanCard, UpcomingEvents } from '@/components/home/HomeSections';
import { LookCard } from '@/components/home/LookCard';
import { useQuickAdd } from '@/components/add/QuickAdd';
import { AlternativesSheet } from '@/components/outfits/AlternativesSheet';
import { RejectSheet } from '@/components/outfits/RejectSheet';
import {
  Button,
  Chip,
  ChipGroup,
  EmptyState,
  ErrorState,
  Icon,
  OfflineBanner,
  Screen,
  Skeleton,
  SkeletonCard,
  SkeletonGroup,
  Text,
  useToast,
} from '@/components/ui';
import { WeatherSummary } from '@/components/WeatherSummary';
import { today } from '@/lib/dates';
import { capitalize, formatLongDate } from '@/lib/format';
import { options, statusLabel, subcategoryLabel } from '@/lib/vocab';
import { radius, space, useLargeText, useTheme } from '@/theme';
import { greetingSubtitle, greetingTitle } from '@/lib/greeting';

type Busy = 'accept' | 'reject' | 'save' | 'wear';
type RejectReasons = NonNullable<FeedbackRequest['reasons']>;

const RECOMMENDATION_COUNT = 4;

export default function HomeScreen() {
  const { t } = useTranslation('home');
  const router = useRouter();
  const toast = useToast();
  const { colors } = useTheme();
  const large = useLargeText();
  const quickAdd = useQuickAdd();
  const date = today();

  const home = useHome();
  const [pickedOccasion, setPickedOccasion] = useState<string | null>(null);
  const [adjustments, setAdjustments] = useState<Adjustments>({});
  const [seed, setSeed] = useState<number | undefined>(undefined);
  const [exclude, setExclude] = useState<string[]>([]);
  const [refreshing, setRefreshing] = useState(false);

  const [swapOutfit, setSwapOutfit] = useState<OutfitDto | null>(null);
  const [rejectOutfit, setRejectOutfit] = useState<OutfitDto | null>(null);
  const [moreOutfit, setMoreOutfit] = useState<OutfitDto | null>(null);
  const [markingGarmentId, setMarkingGarmentId] = useState<string | null>(null);
  const [page, setPage] = useState(0);
  const { width } = useWindowDimensions();
  const listRef = useRef<FlatList<OutfitDto>>(null);
  const cardWidth = width - space.xl * 2;

  const suggested = home.data?.suggestedOccasion;
  const occasion = pickedOccasion ?? suggested?.id ?? undefined;
  const hasGarments = (home.data?.garmentCount ?? 1) > 0;

  const request = useMemo<RecommendationRequest>(() => {
    const req: RecommendationRequest = { date, count: RECOMMENDATION_COUNT };
    if (occasion) req.occasion = occasion;
    if (suggested?.fromEventId && occasion === suggested.id) req.eventId = suggested.fromEventId;
    const adj = compactAdjustments(adjustments);
    if (adj) req.adjustments = adj;
    if (seed !== undefined) req.seed = seed;
    if (exclude.length) req.exclude = exclude;
    return req;
  }, [date, occasion, suggested?.fromEventId, suggested?.id, adjustments, seed, exclude]);

  // Wait for /home (it tells us the suggested occasion) unless it failed.
  const paused = home.error instanceof ApiError && home.error.code === 'budget_paused';
  const homeSettled = home.data !== undefined || home.isError;
  const recs = useRecommendations(request, homeSettled && hasGarments && !paused);

  const feedback = useOutfitFeedback();
  const wear = useWearOutfit();
  const changeStatus = useChangeGarmentStatus();

  const busyFor = (outfitId: string): Busy | null => {
    if (wear.isPending && wear.variables?.id === outfitId) return 'wear';
    if (feedback.isPending && feedback.variables?.id === outfitId) {
      const a = feedback.variables.action;
      return a === 'accept' ? 'accept' : a === 'reject' ? 'reject' : 'save';
    }
    return null;
  };

  /** New looks start from the first one: the list keeps its scroll when only its data changes. */
  const toFirstLook = () => {
    setPage(0);
    listRef.current?.scrollToOffset({ offset: 0, animated: false });
  };

  const regenerate = () => {
    Haptics.selectionAsync().catch(() => {});
    setSeed(Math.floor(Math.random() * 1_000_000));
    toFirstLook();
  };

  const adjust = (k: AdjustmentKey) => {
    setAdjustments((a) => toggleAdjustment(a, k));
    toFirstLook();
  };

  const sendFeedback = (outfit: OutfitDto, body: FeedbackRequest, successMessage: string, after?: () => void) => {
    feedback.mutate(
      { id: outfit.id, ...body },
      {
        onSuccess: () => {
          toast.show({ message: successMessage, tone: 'success' });
          after?.();
        },
        onError: (e) => toast.show({ message: errorMessage(e), tone: 'error' }),
      },
    );
  };

  const onReject = (reasons: RejectReasons) => {
    if (!rejectOutfit) return;
    const outfit = rejectOutfit;
    sendFeedback(outfit, { action: 'reject', reasons: reasons.length ? reasons : undefined }, t('toasts.rejected'), () => setRejectOutfit(null));
  };

  const onWear = (outfit: OutfitDto) => {
    wear.mutate(
      { id: outfit.id, date },
      {
        onSuccess: () => {
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
          toast.show({ message: t('toasts.worn'), tone: 'success' });
        },
        onError: (e) => toast.show({ message: errorMessage(e), tone: 'error' }),
      },
    );
  };

  const onMarkUnavailable = (garment: GarmentDto, status: Extract<GarmentStatus, 'laundry' | 'stored'>) => {
    if (changeStatus.isPending) return;
    setMarkingGarmentId(garment.id);
    changeStatus.mutate(
      { id: garment.id, status },
      {
        onSuccess: () => {
          setMoreOutfit(null);
          setExclude((prev) => (prev.includes(garment.id) ? prev : [...prev, garment.id]));
          regenerate();
          toast.show({
            message: t('toasts.statusChanged', { name: garment.name || subcategoryLabel(garment.subcategory), status: statusLabel(status).toLowerCase() }),
            tone: 'success',
          });
        },
        onError: (e) => toast.show({ message: errorMessage(e), tone: 'error' }),
        onSettled: () => setMarkingGarmentId(null),
      },
    );
  };

  const onRefresh = async () => {
    setRefreshing(true);
    try {
      await Promise.all([home.refetch(), hasGarments ? recs.refetch() : Promise.resolve()]);
    } finally {
      setRefreshing(false);
    }
  };

  const greeting = recs.data?.greeting ?? home.data?.greeting ?? null;
  const weather = recs.data?.weather ?? home.data?.weather ?? null;
  const weatherError = recs.data?.weatherError ?? home.data?.weatherError ?? null;
  const visibleOutfits = (recs.data?.outfits ?? []).filter((o) => o.status !== 'rejected');
  // The last look discarded leaves the page past the end.
  const current = Math.min(page, visibleOutfits.length - 1);
  const activeAdjustments = ADJUSTMENT_KEYS.filter((k) => isAdjustmentActive(adjustments, k));

  // --- Full-screen states -----------------------------------------------------
  if (home.data === undefined && home.isError) {
    return (
      <Screen edges={[]} testID="home-screen" onRefresh={onRefresh} refreshing={refreshing}>
        <HomeToolbar />
        <Greeting date={date} title={t('title')} />
        <OfflineBanner />
        <ErrorState error={home.error} onRetry={() => home.refetch()} title={t('errors.homeTitle')} />
        {paused ? (
          <Button icon="shopping-bag" label={t('stores.title', { ns: 'shop' })} onPress={() => router.push('/shop/stores')} testID="home-stores" />
        ) : <AssistantEntry />}
      </Screen>
    );
  }

  if (home.data === undefined) {
    return (
      <Screen edges={[]} testID="home-screen">
        <HomeToolbar />
        <SkeletonGroup label={t('outfits.loading')} style={{ gap: space.md, paddingTop: space.xl }}>
          <Skeleton width="40%" height={12} />
          <Skeleton width="80%" height={36} />
          <Skeleton height={96} radius={radius.lg} />
        </SkeletonGroup>
        <SkeletonCard height={360} />
      </Screen>
    );
  }

  const homeData = home.data;

  return (
    <Screen edges={[]} testID="home-screen" onRefresh={onRefresh} refreshing={refreshing}>
      <HomeToolbar />
      <Greeting date={date} title={greetingTitle(greeting) ?? t('greetingFallback')} subtitle={greetingSubtitle(greeting)} />
      <OfflineBanner />

      <WeatherSummary weather={weather} weatherError={weatherError} />

      {homeData.todayPlan ? <TodayPlanCard plan={homeData.todayPlan} /> : null}

      {!hasGarments ? (
        <EmptyState
          icon="camera"
          title={t('emptyWardrobe.title')}
          body={t('emptyWardrobe.body')}
          actionLabel={t('emptyWardrobe.action')}
          onAction={quickAdd.open}
          secondaryLabel={t('emptyWardrobe.secondary')}
          onSecondary={() => router.push('/assistant')}
          testID="home-empty-wardrobe"
        />
      ) : (
        <View style={{ gap: space.lg }}>
          <View style={[styles.sectionHead, large && styles.sectionHeadLarge]}>
            <Text variant="title" style={large ? undefined : { flex: 1 }} accessibilityRole="header">
              {t('look.title')}
            </Text>
            {recs.isFetching ? <ActivityIndicator size="small" color={colors.inkMuted} /> : null}
            <Pressable onPress={regenerate} disabled={recs.isFetching} accessibilityRole="button" accessibilityLabel={t('outfits.regenerate')} accessibilityHint={t('outfits.regenerateHint')} hitSlop={8} testID="home-regenerate">
              <Text variant="smallStrong" tone={recs.isFetching ? 'subtle' : 'default'}>
                {t('look.more')}
              </Text>
            </Pressable>
          </View>

          <View style={styles.bleed}>
            <ChipGroup
              options={options.occasions}
              value={occasion ?? null}
              onChange={(v) => {
                if (typeof v === 'string') {
                  Haptics.selectionAsync().catch(() => {});
                  setPickedOccasion(v);
                  toFirstLook();
                }
              }}
              allowDeselect={false}
              scroll
              testIDPrefix="home-occasion"
              accessibilityLabel={t('occasionsLabel')}
              inset={space.xl}
            />
          </View>
          {suggested?.fromEventId && occasion === suggested.id ? (
            <Text variant="caption" tone="muted">
              {t('occasionFromEvent', { label: suggested.label })}
            </Text>
          ) : null}

          {activeAdjustments.length ? (
            <View style={styles.adjustRow} accessibilityLabel={t('adjustments.overline')}>
              {activeAdjustments.map((k: AdjustmentKey) => (
                <Chip
                  key={k}
                  label={t(`adjustments.${k}`)}
                  icon="x"
                  selected
                  size="sm"
                  onPress={() => adjust(k)}
                  accessibilityHint={t('adjustments.removeHint')}
                  testID={`home-adjust-active-${k}`}
                />
              ))}
            </View>
          ) : null}

          {recs.data?.warnings.length ? (
            <View style={[styles.warnings, { backgroundColor: colors.warningSoft }]} accessibilityRole="summary" testID="home-warnings">
              <View style={styles.warningsHead}>
                <Icon name="alert-circle" size={16} color={colors.warning} />
                <Text variant="smallStrong" color={colors.warning}>
                  {t('outfits.warningsTitle')}
                </Text>
              </View>
              {recs.data.warnings.map((w, i) => (
                <Text key={i} variant="small" color={colors.warning}>
                  {w}
                </Text>
              ))}
            </View>
          ) : null}

          {recs.data === undefined ? (
            recs.isError ? (
              <ErrorState error={recs.error} onRetry={() => recs.refetch()} title={t('outfits.errorTitle')} compact />
            ) : (
              <SkeletonCard height={cardWidth * 1.25} testID="home-outfits-loading" />
            )
          ) : visibleOutfits.length === 0 ? (
            <EmptyState
              compact
              icon="layers"
              title={t('outfits.noneTitle')}
              body={recs.data.outfits.length > 0 ? t('outfits.allRejected') : t('outfits.noneBody')}
              actionLabel={t('outfits.regenerate')}
              onAction={regenerate}
              testID="home-outfits-empty"
            />
          ) : (
            <View style={{ gap: space.md }} testID="home-outfits">
              {recs.isError ? <Text variant="small" tone="danger">{errorMessage(recs.error)}</Text> : null}
              <View style={styles.bleed}>
                <FlatList
                  ref={listRef}
                  data={visibleOutfits}
                  keyExtractor={(o) => o.id}
                  horizontal
                  pagingEnabled={false}
                  snapToInterval={cardWidth + space.md}
                  decelerationRate="fast"
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={{ paddingHorizontal: space.xl, gap: space.md }}
                  onMomentumScrollEnd={(e) => {
                    const p = Math.round(e.nativeEvent.contentOffset.x / (cardWidth + space.md));
                    if (p !== page) Haptics.selectionAsync().catch(() => {});
                    setPage(p);
                  }}
                  renderItem={({ item: outfit, index: i }) => (
                    <LookCard
                      outfit={outfit}
                      width={cardWidth}
                      testID={`home-outfit-${i}`}
                      busy={busyFor(outfit.id) === 'wear' ? 'wear' : busyFor(outfit.id) === 'save' ? 'save' : busyFor(outfit.id) === 'reject' ? 'reject' : null}
                      onWear={() => onWear(outfit)}
                      onToggleSave={() => sendFeedback(outfit, { action: outfit.isSaved ? 'unsave' : 'save' }, outfit.isSaved ? t('toasts.unsaved') : t('toasts.saved'))}
                      onSwap={() => setSwapOutfit(outfit)}
                      onReject={() => setRejectOutfit(outfit)}
                      onMore={() => setMoreOutfit(outfit)}
                    />
                  )}
                />
              </View>
              {visibleOutfits.length > 1 ? (
                <View style={styles.dots} accessibilityLabel={t('look.page', { current: current + 1, total: visibleOutfits.length })}>
                  {visibleOutfits.map((o, i) => (
                    <View key={o.id} style={[styles.dot, { backgroundColor: i === current ? colors.ink : colors.lineStrong, width: i === current ? 16 : 6 }]} />
                  ))}
                </View>
              ) : null}
            </View>
          )}
        </View>
      )}

      {homeData.pendingReviewCount > 0 ? <PendingReviewsBanner count={homeData.pendingReviewCount} /> : null}

      <UpcomingEvents events={homeData.upcomingEvents} />

      <AssistantEntry />

      <AlternativesSheet outfit={swapOutfit} visible={!!swapOutfit} onClose={() => setSwapOutfit(null)} />
      <RejectSheet visible={!!rejectOutfit} onClose={() => setRejectOutfit(null)} onSubmit={onReject} loading={feedback.isPending && feedback.variables?.action === 'reject'} />
      <MoreOptionsSheet
        outfit={moreOutfit}
        visible={!!moreOutfit}
        onClose={() => setMoreOutfit(null)}
        adjustments={adjustments}
        onToggleAdjustment={adjust}
        onRegenerate={regenerate}
        onMarkUnavailable={onMarkUnavailable}
        markingGarmentId={markingGarmentId}
      />
    </Screen>
  );
}

/** "+" (Añadir) and the profile, in the native toolbar of Hoy. */
function HomeToolbar() {
  const { t } = useTranslation();
  const router = useRouter();
  const quickAdd = useQuickAdd();
  return (
    <Stack.Toolbar placement="right">
      <Stack.Toolbar.Button icon="plus" accessibilityLabel={t('nav.add')} onPress={quickAdd.open} />
      <Stack.Toolbar.Button icon="person.crop.circle" accessibilityLabel={t('nav.profile')} onPress={() => router.push('/profile')} />
    </Stack.Toolbar>
  );
}

/** The greeting under the large title, with today's date. */
function Greeting({ date, title, subtitle }: { date: string; title: string; subtitle?: string | null }) {
  return (
    <View style={styles.greeting} testID="home-greeting">
      <Text variant="heading" accessibilityRole="header">
        {title}
      </Text>
      <Text variant="small" tone="muted">
        {[capitalize(formatLongDate(date)), subtitle].filter(Boolean).join(' · ')}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  greeting: { gap: space.xs, paddingTop: space.sm },
  sectionHead: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  sectionHeadLarge: { flexDirection: 'column', alignItems: 'flex-start', gap: space.sm },
  bleed: { marginHorizontal: -space.xl },
  dots: { flexDirection: 'row', justifyContent: 'center', gap: 6 },
  dot: { height: 6, borderRadius: 3 },
  adjustRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm },
  fetching: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  warnings: { padding: space.md, borderRadius: radius.md, gap: space.xs },
  warningsHead: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
});
