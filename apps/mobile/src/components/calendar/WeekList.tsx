import type { CalendarDayDto } from '@dressit/shared';
import { memo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { formatTime, formatWeekdayShort } from '@/lib/format';
import { parseISODate } from '@/lib/dates';
import { hairline, radius, space, useTheme } from '@/theme';

import { Icon, Text } from '../ui';
import { dayA11yLabel, lookName } from './labels';
import { LookFigure } from './LookFigure';
import { dayLook } from './model';

export interface WeekListProps {
  days: string[];
  byDate: Map<string, CalendarDayDto>;
  today: string;
  nextToPlan: string | null;
  onPressDay: (date: string) => void;
}

/** The week as a list: a bigger figure per day, what it is and that day's first event. */
export function WeekList({ days, byDate, today, nextToPlan, onPressDay }: WeekListProps) {
  const { colors } = useTheme();
  return (
    <View testID="calendar-week">
      {days.map((date, i) => (
        <View key={date} style={i > 0 ? { borderTopWidth: hairline, borderTopColor: colors.line } : undefined}>
          <WeekRow date={date} day={byDate.get(date)} today={today} next={date === nextToPlan} onPress={onPressDay} />
        </View>
      ))}
    </View>
  );
}

const WeekRow = memo(function WeekRow({ date, day, today, next, onPress }: { date: string; day: CalendarDayDto | undefined; today: string; next: boolean; onPress: (d: string) => void }) {
  const { colors } = useTheme();
  const { t } = useTranslation('calendar');
  const dl = dayLook(day, today);
  const isToday = date === today;
  const status =
    dl.state === 'worn' ? (isToday ? t('day.wornToday') : t('day.worn')) : dl.state === 'planned' ? t('day.planned') : dl.state === 'missed' ? t('day.missed') : dl.state === 'garments' ? t('day.garmentsOnly') : null;
  const event = day?.events[0];
  return (
    <Pressable
      onPress={() => onPress(date)}
      accessibilityRole="button"
      accessibilityLabel={dayA11yLabel(t, date, dl, today)}
      accessibilityHint={t('day.a11yHint')}
      testID={`calendar-day-${date}`}
      style={({ pressed }) => [styles.row, { opacity: pressed ? 0.7 : 1 }]}
    >
      <View style={styles.dateCol}>
        <Text variant="caption" tone={isToday ? 'default' : 'subtle'} maxFontSizeMultiplier={1.2}>
          {formatWeekdayShort(date).replace('.', '').toUpperCase()}
        </Text>
        <View style={[styles.dayNumber, isToday && { backgroundColor: colors.ink }]}>
          <Text variant="heading" color={isToday ? colors.inkInverse : colors.ink} maxFontSizeMultiplier={1.2}>
            {parseISODate(date).getDate()}
          </Text>
        </View>
      </View>
      <View style={styles.figure}>
        {dl.state === 'empty' ? (
          <View style={[styles.slot, next && { backgroundColor: colors.photo }]}>
            {date >= today ? <Icon name="plus" size={next ? 20 : 16} color={next ? colors.ink : colors.lineStrong} /> : null}
          </View>
        ) : (
          <LookFigure look={dl.look} garments={dl.garments} state={dl.state} testID={`calendar-day-${date}-look`} />
        )}
      </View>
      <View style={styles.info}>
        {status ? (
          <Text variant="overline" tone={dl.state === 'worn' || dl.state === 'garments' ? 'default' : 'subtle'} maxFontSizeMultiplier={1.4}>
            {status}
          </Text>
        ) : null}
        <Text variant="bodyStrong" numberOfLines={2} tone={dl.state === 'empty' ? 'subtle' : 'default'}>
          {dl.look ? lookName(dl.look) : dl.garments.length ? dl.garments.map((g) => g.name).join(', ') : date >= today ? t('actions.plan') : t('day.empty')}
        </Text>
        {dl.look?.render.status === 'pending' ? (
          <Text variant="caption" tone="subtle">
            {t('day.preparing')}
          </Text>
        ) : null}
        {event ? (
          <View style={styles.event}>
            <Icon name="calendar" size={12} color={colors.inkSubtle} />
            <Text variant="caption" tone="muted" numberOfLines={1} style={{ flex: 1 }}>
              {formatTime(event.startsAt)} · {event.title}
            </Text>
          </View>
        ) : null}
      </View>
      <Icon name="chevron-right" size={18} color={colors.lineStrong} />
    </Pressable>
  );
});

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.md },
  dateCol: { width: 44, alignItems: 'center', gap: 2 },
  dayNumber: { minWidth: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 },
  figure: { width: 64 },
  slot: { width: '100%', aspectRatio: 0.42, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  info: { flex: 1, gap: 2 },
  event: { flexDirection: 'row', alignItems: 'center', gap: space.xs, marginTop: 2 },
});
