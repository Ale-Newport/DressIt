import type { CalendarDayDto } from '@dressit/shared';
import { memo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { parseISODate } from '@/lib/dates';
import { radius, space, useTheme } from '@/theme';

import { Icon, Text } from '../ui';
import { dayA11yLabel } from './labels';
import { FIGURE_ASPECT, LookFigure } from './LookFigure';
import { dayLook, WEEKDAY_KEYS } from './model';

/** L M X J V S D */
export function WeekdayHeader() {
  const { t } = useTranslation('calendar');
  return (
    <View style={styles.row} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      {WEEKDAY_KEYS.map((k) => (
        <Text key={k} variant="caption" tone="subtle" align="center" style={styles.weekday} maxFontSizeMultiplier={1.6}>
          {t(`weekdays.${k}`)}
        </Text>
      ))}
    </View>
  );
}

export interface MonthGridProps {
  weeks: string[][];
  /** YYYY-MM of the month shown (other days are left blank). */
  month: string;
  byDate: Map<string, CalendarDayDto>;
  today: string;
  nextToPlan: string | null;
  onPressDay: (date: string) => void;
}

/** The month: one column per weekday, each day its number and, under it, the look on the avatar. */
export function MonthGrid({ weeks, month, byDate, today, nextToPlan, onPressDay }: MonthGridProps) {
  return (
    <View style={styles.grid} testID="calendar-month">
      {weeks.map((week) => (
        <View key={week[0]} style={styles.row}>
          {week.map((date) =>
            date.slice(0, 7) === month ? (
              <DayCell key={date} date={date} day={byDate.get(date)} today={today} next={date === nextToPlan} onPress={onPressDay} />
            ) : (
              <View key={date} style={styles.cell} />
            ),
          )}
        </View>
      ))}
    </View>
  );
}

interface DayCellProps {
  date: string;
  day: CalendarDayDto | undefined;
  today: string;
  /** The next day to plan: a soft grey slot with a "+". */
  next: boolean;
  onPress: (date: string) => void;
}

export const DayCell = memo(function DayCell({ date, day, today, next, onPress }: DayCellProps) {
  const { colors } = useTheme();
  const { t } = useTranslation('calendar');
  const dl = dayLook(day, today);
  const isToday = date === today;
  const planned = dl.state === 'planned' || dl.state === 'missed';
  const empty = dl.state === 'empty';
  const future = date > today;
  return (
    <Pressable
      onPress={() => onPress(date)}
      accessibilityRole="button"
      accessibilityLabel={dayA11yLabel(t, date, dl, today)}
      accessibilityHint={t('day.a11yHint')}
      testID={`calendar-day-${date}`}
      style={({ pressed }) => [styles.cell, { opacity: pressed ? 0.7 : 1 }]}
    >
      <View
        style={[
          styles.number,
          isToday && { backgroundColor: colors.ink },
          !isToday && planned && { borderWidth: 1, borderStyle: 'dashed', borderColor: colors.lineStrong },
        ]}
        testID={planned ? `calendar-day-${date}-planned` : undefined}
      >
        <Text variant="smallStrong" align="center" color={isToday ? colors.inkInverse : empty && date < today ? colors.inkSubtle : colors.ink} maxFontSizeMultiplier={1.6} style={styles.numberText}>
          {parseISODate(date).getDate()}
        </Text>
      </View>
      {empty ? (
        next ? (
          <View style={[styles.slot, { backgroundColor: colors.photo }]} testID={`calendar-day-${date}-next`}>
            <Icon name="plus" size={18} color={colors.ink} />
          </View>
        ) : future || isToday ? (
          <View style={styles.slot} testID={`calendar-day-${date}-add`}>
            <Icon name="plus" size={14} color={colors.lineStrong} />
          </View>
        ) : (
          <View style={styles.slot} />
        )
      ) : (
        <LookFigure look={dl.look} garments={dl.garments} state={dl.state} testID={`calendar-day-${date}-look`} />
      )}
    </Pressable>
  );
});

const styles = StyleSheet.create({
  grid: { gap: space.md },
  row: { flexDirection: 'row', gap: 2 },
  weekday: { flex: 1 },
  cell: { flex: 1, alignItems: 'center', gap: space.xxs },
  number: { minWidth: 26, minHeight: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 3 },
  numberText: { fontSize: 13, lineHeight: 16 },
  slot: { width: '100%', aspectRatio: FIGURE_ASPECT, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
});
