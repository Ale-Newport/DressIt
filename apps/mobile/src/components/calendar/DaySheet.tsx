import type { CalendarAvatarStateDto, CalendarDayDto, CalendarLookDto, OutfitDto } from '@dressit/shared';
import * as Haptics from 'expo-haptics';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { errorMessage } from '@/api/client';
import { useDayWeather } from '@/api/hooks';
import { usePlanLook, useRegenerateLook, useRemoveLook, useWearLook } from '@/api/hooks/calendar';
import { WeatherSummary } from '@/components/WeatherSummary';
import { diffDays } from '@/lib/dates';
import { capitalize, formatLongDate, formatTime } from '@/lib/format';
import { radius, space, useTheme } from '@/theme';

import { AiBadge, Button, GarmentTile, Icon, Sheet, Text, useToast } from '../ui';
import { lookName } from './labels';
import { FIGURE_ASPECT, LookFigure } from './LookFigure';
import { LookPicker } from './LookPicker';
import { canRegenerate, dayLook, type DayState } from './model';

export interface DaySheetProps {
  /** The day open, or null (closed). */
  date: string | null;
  day: CalendarDayDto | undefined;
  today: string;
  avatar: CalendarAvatarStateDto | undefined;
  onClose: () => void;
}

/**
 * A day of the calendar: the look big on the avatar, its garments, the day's weather and events, and
 * what can be done — mark it as worn (today or before), change it (suggestions, saved looks or one
 * already worn), remove it, or make a new image of it.
 */
export function DaySheet({ date, day, today, avatar, onClose }: DaySheetProps) {
  // Keep the last day while the sheet slides out.
  const [shown, setShown] = useState(date);
  const [mode, setMode] = useState<'detail' | 'pick'>('detail');
  const [index, setIndex] = useState(0);
  useEffect(() => {
    if (date) {
      setShown(date);
      setMode('detail');
      setIndex(0);
    }
  }, [date]);
  if (!shown) return null;
  return (
    <DaySheetBody
      date={shown}
      visible={!!date}
      day={day?.date === shown ? day : undefined}
      today={today}
      avatar={avatar}
      mode={mode}
      setMode={setMode}
      index={index}
      setIndex={setIndex}
      onClose={onClose}
    />
  );
}

interface BodyProps {
  date: string;
  visible: boolean;
  day: CalendarDayDto | undefined;
  today: string;
  avatar: CalendarAvatarStateDto | undefined;
  mode: 'detail' | 'pick';
  setMode: (m: 'detail' | 'pick') => void;
  index: number;
  setIndex: (i: number) => void;
  onClose: () => void;
}

function DaySheetBody({ date, visible, day, today, avatar, mode, setMode, index, setIndex, onClose }: BodyProps) {
  const { colors } = useTheme();
  const { t } = useTranslation('calendar');
  const router = useRouter();
  const toast = useToast();
  const { height: windowHeight } = useWindowDimensions();
  const plan = usePlanLook();
  const wear = useWearLook();
  const remove = useRemoveLook();
  const regenerate = useRegenerateLook();

  const looks: Array<{ look: CalendarLookDto; state: DayState }> = [
    ...(day?.worn ?? []).map((look) => ({ look, state: 'worn' as const })),
    ...(day?.planned ?? []).map((look) => ({ look, state: (date < today ? 'missed' : 'planned') as DayState })),
  ];
  const dl = dayLook(day, today);
  const current = looks[Math.min(index, looks.length - 1)] ?? null;
  const look = current?.look ?? null;
  const state: DayState = current?.state ?? dl.state;
  const past = date < today;
  const canLog = date <= today;
  // 'pending': just logged, its real id comes with the next read; until then the server cannot change or remove it.
  const busy = plan.isPending || wear.isPending || remove.isPending || look?.usageId === 'pending';
  const figureHeight = Math.round(Math.min(440, windowHeight * 0.46));
  const inForecast = !past && diffDays(today, date) <= 13;
  const weather = useDayWeather(date, visible && inForecast && mode === 'detail');
  const eventId = day?.events.find((e) => e.occasion)?.id ?? null;

  const fail = (e: unknown) => toast.show({ message: errorMessage(e), tone: 'error' });
  const closeThen = (go: () => void) => {
    onClose();
    setTimeout(go, 0);
  };

  const markWorn = (l: CalendarLookDto) => {
    // A look just worn goes first: stay on it instead of on whichever takes its old place.
    setIndex(0);
    wear.mutate(
      { outfitId: l.outfitId, date },
      {
        onSuccess: () => {
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
          toast.show({ message: date === today ? t('toasts.worn') : t('toasts.wornPast'), tone: 'success' });
        },
        onError: (e) => {
          setIndex(index);
          fail(e);
        },
      },
    );
  };

  /** A look chosen in the picker: logged (a past day, or replacing a worn one) or planned (replacing the plan). */
  const pick = (outfit: OutfitDto) => {
    const done = (message: string) => {
      setMode('detail');
      setIndex(0);
      toast.show({ message, tone: 'success' });
    };
    if (current?.state === 'worn' || past) {
      wear.mutate(
        { outfitId: outfit.id, date, replaceUsageId: current?.state === 'worn' ? current.look.usageId : null },
        { onSuccess: () => done(current ? t('toasts.changed') : t('toasts.wornPast')), onError: fail },
      );
    } else {
      plan.mutate(
        { date, outfitId: outfit.id, planId: current?.look.planId ?? null },
        { onSuccess: () => done(current ? t('toasts.changed') : t('toasts.planned', { date: formatLongDate(date) })), onError: fail },
      );
    }
  };

  const removeLook = (l: CalendarLookDto) =>
    remove.mutate(
      { date, usageId: l.usageId, planId: l.planId },
      {
        onSuccess: () => {
          setIndex(0);
          toast.show({ message: t('toasts.removed'), tone: 'success' });
        },
        onError: fail,
      },
    );

  const status =
    state === 'worn' ? (date === today ? t('day.wornToday') : t('day.worn')) : state === 'planned' ? t('day.planned') : state === 'missed' ? t('day.missed') : state === 'garments' ? t('day.garmentsOnly') : date === today ? t('day.today') : t('day.empty');

  const footer =
    mode === 'pick' ? null : (
      <View style={{ gap: space.sm }}>
        {look && (state === 'planned' || state === 'missed') && canLog ? (
          <Button label={past ? t('actions.wearPast') : t('actions.wear')} icon="check" onPress={() => markWorn(look)} loading={wear.isPending} disabled={busy} testID="calendar-sheet-wear" />
        ) : null}
        {!look ? (
          <Button
            label={past ? t('actions.log') : t('actions.plan')}
            icon="plus"
            accessibilityHint={past ? t('actions.logHint') : t('actions.planHint')}
            onPress={() => setMode('pick')}
            testID="calendar-sheet-plan"
          />
        ) : (
          <View style={styles.actions}>
            <Button size="sm" variant="secondary" icon="repeat" label={t('actions.change')} onPress={() => setMode('pick')} disabled={busy} testID="calendar-sheet-change" />
            {canRegenerate(look, avatar) ? (
              <Button
                size="sm"
                variant="ghost"
                icon="refresh-cw"
                label={regenerate.isPending ? t('actions.regenerating') : t('actions.regenerate')}
                loading={regenerate.isPending}
                onPress={() =>
                  regenerate.mutate(look.outfitId, {
                    onSuccess: () => toast.show({ message: t('toasts.regenerating') }),
                    onError: fail,
                  })
                }
                testID="calendar-sheet-regenerate"
              />
            ) : null}
            <Button size="sm" variant="ghost" icon="external-link" label={t('actions.open')} onPress={() => closeThen(() => router.push({ pathname: '/outfit/[id]', params: { id: look.outfitId } }))} testID="calendar-sheet-open" />
            <Button
              size="sm"
              variant="ghost"
              icon="trash-2"
              label={state === 'worn' ? t('actions.removeWorn') : t('actions.remove')}
              onPress={() => removeLook(look)}
              loading={remove.isPending}
              disabled={busy}
              testID="calendar-sheet-remove"
            />
          </View>
        )}
      </View>
    );

  return (
    <Sheet visible={visible} onClose={onClose} title={capitalize(formatLongDate(date))} subtitle={status} footer={footer} testID="calendar-sheet" maxHeight={0.92}>
      {mode === 'pick' ? (
        <View style={{ gap: space.md }}>
          <Button size="sm" variant="ghost" icon="arrow-left" label={t('actions.back')} onPress={() => setMode('detail')} style={styles.back} testID="calendar-sheet-back" />
          <LookPicker date={date} today={today} eventId={eventId} excludeOutfitId={look?.outfitId} onPick={pick} busy={busy} />
        </View>
      ) : (
        <>
          {looks.length > 1 ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.switcher}>
              {looks.map((l, i) => (
                <Pressable
                  key={`${l.state}-${l.look.outfitId}`}
                  onPress={() => setIndex(i)}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: i === index }}
                  accessibilityLabel={lookName(l.look)}
                  style={[styles.mini, { borderColor: i === index ? colors.ink : colors.line }]}
                  testID={`calendar-sheet-look-${i}`}
                >
                  <LookFigure look={l.look} state={l.state} />
                </Pressable>
              ))}
            </ScrollView>
          ) : null}

          {look || dl.garments.length ? (
            <View style={styles.hero} testID="calendar-sheet-hero">
              <View style={{ height: figureHeight, width: Math.round(figureHeight * FIGURE_ASPECT) }}>
                <LookFigure look={look} garments={dl.garments} state={state === 'planned' || state === 'missed' ? 'worn' : state} variant="full" style={{ height: figureHeight, width: Math.round(figureHeight * FIGURE_ASPECT) }} testID="calendar-sheet-figure" />
                {look?.render.image?.generatedBy ? <AiBadge compact /> : null}
              </View>
              {look ? (
                <Text variant="subheading" align="center" numberOfLines={2}>
                  {lookName(look)}
                </Text>
              ) : null}
              {look?.render.status === 'pending' ? (
                <Text variant="caption" tone="muted" align="center" testID="calendar-sheet-preparing">
                  {t('day.preparing')} {t('day.preparingHint')}
                </Text>
              ) : look?.render.status === 'failed' ? (
                <Text variant="caption" tone="warning" align="center" testID="calendar-sheet-failed">
                  {look.render.error ?? t('day.renderFailed')}
                </Text>
              ) : look?.render.image?.generatedBy ? (
                <Text variant="caption" tone="subtle" align="center">
                  {t('day.aiNote')}
                </Text>
              ) : null}
            </View>
          ) : (
            <View style={[styles.emptyHero, { backgroundColor: colors.photo }]} testID="calendar-sheet-empty">
              <Icon name={past ? 'clock' : 'plus'} size={22} color={colors.inkMuted} />
              <Text variant="body" tone="muted" align="center">
                {past ? t('day.noLookPast') : t('day.noLookFuture')}
              </Text>
            </View>
          )}

          {look ? (
            <View style={{ gap: space.sm }}>
              <Text variant="overline" tone="muted">
                {t('day.garments')}
              </Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.garments}>
                {look.outfit.items
                  .filter((i) => i.garment)
                  .map((i) => (
                    <View key={i.garment!.id} style={styles.garment}>
                      <GarmentTile garment={i.garment!} dense onPress={() => closeThen(() => router.push({ pathname: '/garment/[id]', params: { id: i.garment!.id } }))} testID={`calendar-sheet-garment-${i.garment!.id}`} />
                    </View>
                  ))}
              </ScrollView>
            </View>
          ) : null}

          {inForecast && (weather.data || weather.isError) ? (
            <View style={{ gap: space.sm }}>
              <Text variant="overline" tone="muted">
                {t('day.weather')}
              </Text>
              <WeatherSummary weather={weather.data ?? null} weatherError={weather.isError ? errorMessage(weather.error) : null} compact />
            </View>
          ) : null}

          {day?.events.length ? (
            <View style={{ gap: space.sm }} testID="calendar-sheet-events">
              <Text variant="overline" tone="muted">
                {t('day.events')}
              </Text>
              {day.events.map((e) => (
                <View key={e.id} style={styles.eventRow}>
                  <Icon name="calendar" size={14} color={colors.inkMuted} />
                  <Text variant="small" style={{ flex: 1 }} numberOfLines={2}>
                    {e.title}
                  </Text>
                  <Text variant="caption" tone="muted">
                    {formatTime(e.startsAt)}
                  </Text>
                </View>
              ))}
            </View>
          ) : null}
        </>
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  back: { alignSelf: 'flex-start' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
  switcher: { gap: space.sm, paddingVertical: space.xs },
  mini: { width: 44, borderWidth: 1, borderRadius: radius.sm, padding: 2 },
  hero: { alignItems: 'center', gap: space.sm },
  emptyHero: { alignItems: 'center', justifyContent: 'center', gap: space.sm, borderRadius: radius.lg, paddingVertical: space.huge, paddingHorizontal: space.xl },
  garments: { gap: space.sm },
  garment: { width: 84 },
  eventRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
});
