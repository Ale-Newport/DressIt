import type { CalendarDayDto } from '@dressit/shared';
import { useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { Stack, useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import { useTranslation } from 'react-i18next';
import Animated, { FadeIn, FadeInLeft, FadeInRight } from 'react-native-reanimated';

import { errorMessage } from '@/api/client';
import { prefetchCalendarLooks, useCalendarLooks, useSuggestLooks } from '@/api/hooks/calendar';
import { DaySheet } from '@/components/calendar/DaySheet';
import { MonthGrid, WeekdayHeader } from '@/components/calendar/MonthGrid';
import { type CalendarView, isCurrentPeriod, monthSummary, monthWeeks, nextDayToPlan, periodRange, periodStart, shiftPeriod, suggestionWindow } from '@/components/calendar/model';
import { StreakBadge } from '@/components/calendar/Streak';
import { WeekList } from '@/components/calendar/WeekList';
import { Button, ErrorState, Icon, IconButton, OfflineBanner, Screen, SegmentedControl, Skeleton, SkeletonGroup, Text, useToast } from '@/components/ui';
import { addDays, today as deviceToday } from '@/lib/dates';
import { capitalize, formatMonthYear, formatShortDate } from '@/lib/format';
import { usePremiumGate } from '@/state/premium';
import { radius, space, useTheme } from '@/theme';

/** A horizontal swipe longer than this changes the period. */
const SWIPE_DISTANCE = 56;

/**
 * Outfit calendar: every day the user's avatar wearing that day's look — solid when worn, faded when
 * planned — with the streak of days logged, month and week views, and a day sheet to log, plan, change
 * or reuse looks. Images are made and stored once on the server; the screen polls only while some are
 * still being prepared.
 */
export default function CalendarScreen() {
  const { t } = useTranslation('calendar');
  const { colors, reduceMotion } = useTheme();
  const router = useRouter();
  const toast = useToast();
  const qc = useQueryClient();
  const [view, setView] = useState<CalendarView>('month');
  const [start, setStart] = useState(() => periodStart('month', deviceToday()));
  const [openDate, setOpenDate] = useState<string | null>(null);
  const [direction, setDirection] = useState(0);

  const range = useMemo(() => periodRange(view, start), [view, start]);
  const query = useCalendarLooks(range.from, range.to);
  const data = query.data;
  const today = data?.today ?? deviceToday();
  const byDate = useMemo(() => new Map<string, CalendarDayDto>((data?.days ?? []).map((d) => [d.date, d])), [data?.days]);
  const nextToPlan = useMemo(() => (data ? nextDayToPlan(range.days, byDate, today) : null), [data, range.days, byDate, today]);
  const suggestFor = useMemo(() => (data ? suggestionWindow(range.days, byDate, today) : null), [data, range.days, byDate, today]);
  const summary = useMemo(() => (data && view === 'month' ? monthSummary(data.days, start, today) : null), [data, view, start, today]);
  const suggest = useSuggestLooks();
  const gate = usePremiumGate();

  // Neighbouring periods load in the background (without starting renders) so swiping is instant.
  useEffect(() => {
    for (const delta of [-1, 1]) {
      const r = periodRange(view, shiftPeriod(view, start, delta));
      void prefetchCalendarLooks(qc, r.from, r.to).catch(() => {});
    }
  }, [qc, view, start]);

  // Back on the tab (after planning elsewhere, or the next morning): fresh data.
  const { refetch, dataUpdatedAt } = query;
  useFocusEffect(
    useCallback(() => {
      if (dataUpdatedAt && Date.now() - dataUpdatedAt > 10_000) void refetch();
    }, [refetch, dataUpdatedAt]),
  );
  // Pull to refresh (the background polling doesn't show the spinner).
  const [pulling, setPulling] = useState(false);
  const pull = async () => {
    setPulling(true);
    await refetch().catch(() => {});
    setPulling(false);
  };

  const go = useCallback(
    (delta: number) => {
      Haptics.selectionAsync().catch(() => {});
      setDirection(delta);
      setStart((s) => shiftPeriod(view, s, delta));
    },
    [view],
  );
  const goToday = () => {
    Haptics.selectionAsync().catch(() => {});
    setDirection(0);
    setStart(periodStart(view, today));
  };
  const changeView = (v: CalendarView) => {
    setView(v);
    // Keep the same moment in view: the week of today when it is in the month shown, else the month's first week.
    // A month's first week can start in the month before, so going back uses the week's last day (or today).
    const inWeek = isCurrentPeriod('week', start, today) ? today : addDays(start, 6);
    setStart(v === 'month' ? periodStart('month', inWeek) : periodStart('week', today.slice(0, 7) === start.slice(0, 7) ? today : start));
  };
  const openDay = useCallback((date: string) => {
    Haptics.selectionAsync().catch(() => {});
    setOpenDate(date);
  }, []);

  const swipe = usePanGesture({
    activeOffsetX: [-24, 24],
    failOffsetY: [-16, 16],
    runOnJS: true,
    onDeactivate: (e) => {
      if (e.canceled) return;
      if (e.translationX <= -SWIPE_DISTANCE) go(1);
      else if (e.translationX >= SWIPE_DISTANCE) go(-1);
    },
  });

  const title =
    view === 'month' ? capitalize(formatMonthYear(start)) : t('nav.weekRange', { from: formatShortDate(range.days[0]!), to: formatShortDate(range.days[6]!) });
  const current = isCurrentPeriod(view, start, today);
  const avatar = data?.avatar;
  const nothingYet = !!data && data.stats.streak === 0 && data.stats.loggedThisMonth === 0 && data.days.every((d) => !d.worn.length && !d.planned.length && !d.wornGarments.length);

  const runSuggest = () => {
    if (!suggestFor || !gate.allow('weekPlanner', 'planner')) return;
    suggest.mutate(suggestFor, {
      onSuccess: () => toast.show({ message: t('toasts.suggested'), tone: 'success' }),
      onError: (e) => gate.handleError(e, 'planner') || toast.show({ message: errorMessage(e), tone: 'error' }),
    });
  };

  return (
    <Screen edges={[]} refreshing={pulling} onRefresh={pull} testID="calendar-screen" contentStyle={styles.content}>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button icon="clock.arrow.circlepath" accessibilityLabel={t('actions.history')} onPress={() => router.push('/history')} />
      </Stack.Toolbar>
      <OfflineBanner />
      <StreakBadge streak={data?.stats.streak ?? 0} loggedToday={data?.stats.loggedToday ?? false} />
      <SegmentedControl<CalendarView>
        value={view}
        onChange={changeView}
        accessibilityLabel={t('views.label')}
        segments={[
          { id: 'month', label: t('views.month'), testID: 'calendar-view-month' },
          { id: 'week', label: t('views.week'), testID: 'calendar-view-week' },
        ]}
      />

      <View style={styles.nav}>
        <Text variant="heading" style={styles.title} accessibilityRole="header" accessibilityLiveRegion="polite" testID="calendar-title">
          {title}
        </Text>
        {!current ? <Button size="sm" variant="ghost" label={t('nav.today')} accessibilityHint={t('nav.todayHint')} onPress={goToday} testID="calendar-today" /> : null}
        <IconButton icon="chevron-left" label={view === 'month' ? t('nav.prevMonth') : t('nav.prevWeek')} onPress={() => go(-1)} testID="calendar-prev" />
        <IconButton icon="chevron-right" label={view === 'month' ? t('nav.nextMonth') : t('nav.nextWeek')} onPress={() => go(1)} testID="calendar-next" />
      </View>

      {avatar && !avatar.ready ? (
        <View style={[styles.banner, { backgroundColor: colors.photo }]} testID="calendar-avatar-banner">
          <Icon name="user" size={18} color={colors.ink} />
          <View style={{ flex: 1, gap: space.xs }}>
            <Text variant="smallStrong">{t('empty.avatarTitle')}</Text>
            <Text variant="caption" tone="muted">
              {avatar.missing === 'consent' ? t('empty.avatarConsentBody') : t('empty.avatarBody')}
            </Text>
            <Button size="sm" variant="secondary" label={t('empty.avatarAction')} onPress={() => router.push('/profile/avatar')} style={styles.bannerButton} testID="calendar-avatar-setup" />
          </View>
        </View>
      ) : avatar && !avatar.rendering ? (
        <Text variant="caption" tone="subtle" testID="calendar-rendering-down">
          {t('empty.renderingDown')}
        </Text>
      ) : null}

      {data === undefined ? (
        query.isError ? (
          <ErrorState error={query.error} onRetry={() => query.refetch()} />
        ) : (
          <CalendarSkeleton view={view} />
        )
      ) : (
        <GestureDetector gesture={swipe}>
          <Animated.View key={`${view}-${start}`} entering={reduceMotion ? undefined : (direction > 0 ? FadeInRight : direction < 0 ? FadeInLeft : FadeIn).duration(200)} style={{ gap: space.md }}>
            {nothingYet ? (
              <View style={styles.intro} testID="calendar-intro">
                <Text variant="subheading">{t('empty.nothingTitle')}</Text>
                <Text variant="small" tone="muted">
                  {t('empty.nothingBody')}
                </Text>
                <Button size="sm" label={t('empty.nothingAction')} icon="plus" onPress={() => openDay(today)} style={styles.bannerButton} testID="calendar-intro-plan" />
              </View>
            ) : null}
            {view === 'month' ? (
              <>
                <WeekdayHeader />
                <MonthGrid weeks={monthWeeks(start)} month={start.slice(0, 7)} byDate={byDate} today={today} nextToPlan={nextToPlan} onPressDay={openDay} />
              </>
            ) : (
              <WeekList days={range.days} byDate={byDate} today={today} nextToPlan={nextToPlan} onPressDay={openDay} />
            )}
          </Animated.View>
        </GestureDetector>
      )}

      {data ? (
        <View style={styles.footer}>
          {suggestFor ? (
            <Button
              variant="secondary"
              icon="zap"
              label={suggest.isPending ? t('actions.suggesting') : t('actions.suggestWeek')}
              accessibilityHint={t('actions.suggestHint')}
              loading={suggest.isPending}
              onPress={runSuggest}
              testID="calendar-suggest"
            />
          ) : null}
          <View style={styles.legend} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <View style={styles.legendItem}>
              <View style={[styles.dot, { backgroundColor: colors.ink }]} />
              <Text variant="caption" tone="muted">
                {t('legend.worn')}
              </Text>
            </View>
            <View style={styles.legendItem}>
              <View style={[styles.dot, styles.dashed, { borderColor: colors.inkSubtle }]} />
              <Text variant="caption" tone="muted">
                {t('legend.planned')}
              </Text>
            </View>
          </View>
          {summary ? (
            <View style={[styles.summary, { borderColor: colors.line }]} testID="calendar-summary">
              <Text variant="smallStrong">
                {t('summary.logged', { count: summary.logged })}
                {summary.elapsed ? ` / ${summary.elapsed}` : ''}
                {summary.planned ? ` · ${t('summary.planned', { count: summary.planned })}` : ''}
              </Text>
              {data.stats.mostWorn && isCurrentPeriod('month', start, today) ? (
                <Text variant="caption" tone="muted" testID="calendar-most-worn">
                  {t('summary.mostWorn', { name: data.stats.mostWorn.garment.name, count: data.stats.mostWorn.days })}
                </Text>
              ) : null}
              {data.stats.bestStreak > 1 ? (
                <Text variant="caption" tone="muted">
                  {t('streak.best', { count: data.stats.bestStreak })}
                </Text>
              ) : null}
            </View>
          ) : null}
          {avatar?.ready ? (
            <Text variant="caption" tone="subtle">
              {t('legend.ai')}
            </Text>
          ) : null}
          <View style={styles.links}>
            <Button size="sm" variant="ghost" icon="calendar" label={t('actions.planner')} onPress={() => router.push('/planner')} testID="calendar-planner" />
          </View>
        </View>
      ) : null}

      <DaySheet date={openDate} day={openDate ? byDate.get(openDate) : undefined} today={today} avatar={avatar} onClose={() => setOpenDate(null)} />
    </Screen>
  );
}

function CalendarSkeleton({ view }: { view: CalendarView }) {
  return (
    <SkeletonGroup style={{ gap: space.md }} testID="calendar-skeleton">
      {Array.from({ length: view === 'month' ? 3 : 4 }, (_, r) => (
        <View key={r} style={view === 'month' ? styles.skeletonRow : styles.skeletonWeek}>
          {view === 'month' ? (
            Array.from({ length: 7 }, (_, c) => (
              <View key={c} style={{ flex: 1, gap: space.xs, alignItems: 'center' }}>
                <Skeleton width={18} height={12} />
                <Skeleton height={96} radius={radius.md} />
              </View>
            ))
          ) : (
            <>
              <Skeleton width={40} height={40} radius={20} />
              <Skeleton width={56} height={120} radius={radius.md} />
              <View style={{ flex: 1, gap: space.xs }}>
                <Skeleton width="40%" height={10} />
                <Skeleton width="80%" height={14} />
              </View>
            </>
          )}
        </View>
      ))}
    </SkeletonGroup>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: space.lg, gap: space.lg, paddingTop: space.sm },
  nav: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: space.xs },
  title: { flexGrow: 1, flexShrink: 1, minWidth: 160 },
  banner: { flexDirection: 'row', gap: space.md, padding: space.lg, borderRadius: radius.lg },
  bannerButton: { alignSelf: 'flex-start', marginTop: space.xs },
  intro: { gap: space.xs },
  footer: { gap: space.md },
  legend: { flexDirection: 'row', gap: space.lg },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  dot: { width: 10, height: 10, borderRadius: 5 },
  dashed: { borderWidth: 1, borderStyle: 'dashed' },
  summary: { gap: space.xs, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: space.md },
  links: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  skeletonRow: { flexDirection: 'row', gap: 2 },
  skeletonWeek: { flexDirection: 'row', alignItems: 'center', gap: space.md },
});
