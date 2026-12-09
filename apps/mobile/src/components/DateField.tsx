import { DatePicker, Host } from '@expo/ui/swift-ui';
import { accessibilityIdentifier, accessibilityLabel as a11yLabel, datePickerStyle, environment, labelsHidden, tint } from '@expo/ui/swift-ui/modifiers';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Platform, Pressable, StyleSheet, View } from 'react-native';

import i18n from '@/i18n';
import { addMonths, hhmmToMinutes, isSameMonth, minutesToHHMM, monthGrid, parseISODate, toISODate, today } from '@/lib/dates';
import { capitalize, formatLongDate, formatMonthYear } from '@/lib/format';
import { hairline, radius, space, useTheme } from '@/theme';

import { Button, Icon, IconButton, Sheet, Text } from './ui';

const NATIVE = Platform.OS === 'ios';
/** The system pickers follow the app's language, not the phone's. */
const pickerLocale = () => (i18n.language === 'en' ? 'en_GB' : 'es_ES');
/** Noon local, so a time-zone shift never moves the day. */
const noon = (iso: string) => {
  const d = parseISODate(iso);
  d.setHours(12, 0, 0, 0);
  return d;
};
const clamp = (d: string, min?: string, max?: string) => (min && d < min ? min : max && d > max ? max : d);

export interface MonthCalendarProps {
  value: string | null;
  onChange: (date: string) => void;
  min?: string;
  max?: string;
  /** Optional marker per date (e.g. planned outfits). */
  marked?: (date: string) => boolean;
  month?: string;
  onMonthChange?: (month: string) => void;
  testID?: string;
}

/** Accessible month grid (Monday first). Dates are local `YYYY-MM-DD`. */
export function MonthCalendar({ value, onChange, min, max, marked, month: controlledMonth, onMonthChange, testID = 'month-calendar' }: MonthCalendarProps) {
  const { colors } = useTheme();
  const [innerMonth, setInnerMonth] = useState(value ?? today());
  const month = controlledMonth ?? innerMonth;
  const setMonth = (m: string) => (onMonthChange ? onMonthChange(m) : setInnerMonth(m));
  const { t: tr } = useTranslation();
  const days = monthGrid(month);
  const t = today();
  const weekdays = tr('dateField.weekdays', { returnObjects: true }) as string[];
  const weekdaysLong = tr('dateField.weekdaysLong', { returnObjects: true }) as string[];
  return (
    <View style={{ gap: space.sm }} testID={testID}>
      <View style={styles.head}>
        <IconButton icon="chevron-left" label={tr('dateField.prevMonth')} onPress={() => setMonth(addMonths(month, -1))} />
        <Text variant="subheading" accessibilityRole="header">
          {capitalize(formatMonthYear(month))}
        </Text>
        <IconButton icon="chevron-right" label={tr('dateField.nextMonth')} onPress={() => setMonth(addMonths(month, 1))} />
      </View>
      <View style={styles.row}>
        {weekdays.map((d, i) => (
          <Text key={d + i} variant="caption" tone="muted" style={styles.cellText} accessibilityLabel={weekdaysLong[i]} maxFontSizeMultiplier={1.6}>
            {d}
          </Text>
        ))}
      </View>
      <View style={styles.grid}>
        {days.map((d) => {
          const disabled = (min && d < min) || (max && d > max);
          const selected = d === value;
          const inMonth = isSameMonth(d, month);
          return (
            <Pressable
              key={d}
              onPress={() => onChange(d)}
              disabled={!!disabled}
              accessibilityRole="button"
              accessibilityLabel={marked?.(d) ? tr('dateField.withPlans', { date: formatLongDate(d) }) : formatLongDate(d)}
              accessibilityState={{ selected, disabled: !!disabled }}
              testID={`${testID}-${d}`}
              style={[
                styles.cell,
                selected && { backgroundColor: colors.ink },
                d === t && !selected && { borderColor: colors.ink, borderWidth: 1 },
              ]}
            >
              <Text variant="small" maxFontSizeMultiplier={1.6} color={selected ? colors.inkInverse : disabled ? colors.inkSubtle : inMonth ? colors.ink : colors.inkSubtle}>
                {Number(d.slice(8, 10))}
              </Text>
              {marked?.(d) ? <View style={[styles.dot, { backgroundColor: selected ? colors.inkInverse : colors.accent }]} /> : null}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export interface DateFieldProps {
  label: string;
  value: string | null;
  onChange: (date: string) => void;
  min?: string;
  max?: string;
  placeholder?: string;
  testID?: string;
}

/**
 * A date in a form. iOS: the system compact date picker (the "Starts" row in Calendar) once there is
 * a date; with no date yet, a field that opens the system calendar in a sheet. Elsewhere the month grid.
 */
export function DateField(props: DateFieldProps) {
  return NATIVE && props.value ? <NativeDateRow {...props} value={props.value} /> : <DateSheetField {...props} />;
}

function NativeDateRow({ label, value, onChange, min, max, testID = 'date-field' }: DateFieldProps & { value: string }) {
  const { colors, scheme } = useTheme();
  return (
    <View style={styles.formRow}>
      <Text variant="smallStrong" style={styles.formLabel}>
        {label}
      </Text>
      <Host matchContents colorScheme={scheme}>
        <DatePicker
          selection={noon(value)}
          range={min || max ? { start: min ? noon(min) : undefined, end: max ? noon(max) : undefined } : undefined}
          displayedComponents={['date']}
          onDateChange={(d) => {
            const iso = toISODate(d);
            if (iso !== value) onChange(iso);
          }}
          modifiers={[datePickerStyle('compact'), labelsHidden(), environment('locale', pickerLocale()), tint(colors.ink), a11yLabel(label), accessibilityIdentifier(testID)]}
        />
      </Host>
    </View>
  );
}

function DateSheetField({ label, value, onChange, min, max, placeholder, testID = 'date-field' }: DateFieldProps) {
  const { colors, scheme } = useTheme();
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(() => clamp(value ?? today(), min, max));
  const empty = placeholder ?? t('dateField.placeholder');
  const choose = (d: string) => {
    onChange(d);
    setOpen(false);
  };
  const openSheet = () => {
    setDraft(clamp(value ?? today(), min, max));
    setOpen(true);
  };
  const a11y = `${label}: ${value ? formatLongDate(value) : empty}`;
  return (
    <View style={NATIVE ? styles.formRow : { gap: space.xs + 2 }}>
      <Text variant="smallStrong" style={NATIVE ? styles.formLabel : undefined}>
        {label}
      </Text>
      {NATIVE ? (
        // Same capsule as the system compact picker, so the row reads the same before and after.
        <Pressable onPress={openSheet} accessibilityRole="button" accessibilityLabel={a11y} testID={testID} style={[styles.capsule, { backgroundColor: colors.surfaceAlt }]}>
          <Text variant="body" tone={value ? 'default' : 'muted'}>
            {value ? capitalize(formatLongDate(value)) : empty}
          </Text>
        </Pressable>
      ) : (
        <Pressable onPress={openSheet} accessibilityRole="button" accessibilityLabel={a11y} testID={testID} style={[styles.field, { borderColor: colors.line, backgroundColor: colors.surface }]}>
          <Icon name="calendar" size={18} color={colors.inkMuted} />
          <Text variant="body" tone={value ? 'default' : 'subtle'} style={{ flex: 1 }}>
            {value ? capitalize(formatLongDate(value)) : empty}
          </Text>
        </Pressable>
      )}
      <Sheet
        visible={open}
        onClose={() => setOpen(false)}
        title={label}
        testID={`${testID}-sheet`}
        footer={NATIVE ? <Button label={t('dateField.pick', { date: formatLongDate(draft) })} onPress={() => choose(draft)} testID={`${testID}-pick`} /> : undefined}
      >
        {NATIVE ? (
          // The system calendar: tapping a day picks it; the button picks the day already highlighted.
          <Host matchContents={{ vertical: true }} colorScheme={scheme} style={styles.graphical}>
            <DatePicker
              selection={noon(draft)}
              range={min || max ? { start: min ? noon(min) : undefined, end: max ? noon(max) : undefined } : undefined}
              displayedComponents={['date']}
              onDateChange={(d) => choose(clamp(toISODate(d), min, max))}
              modifiers={[datePickerStyle('graphical'), labelsHidden(), environment('locale', pickerLocale()), tint(colors.ink), a11yLabel(label), accessibilityIdentifier(`${testID}-calendar`)]}
            />
          </Host>
        ) : (
          <MonthCalendar value={value} min={min} max={max} testID={`${testID}-calendar`} onChange={choose} />
        )}
      </Sheet>
    </View>
  );
}

export interface TimeFieldProps {
  label: string;
  /** `HH:MM` */
  value: string;
  onChange: (hhmm: string) => void;
  stepMinutes?: number;
  testID?: string;
}

/** A time in a form: the system compact time picker on iOS, a stepper elsewhere. */
export function TimeField(props: TimeFieldProps) {
  return NATIVE ? <NativeTimeRow {...props} /> : <TimeStepper {...props} />;
}

function NativeTimeRow({ label, value, onChange, testID = 'time-field' }: TimeFieldProps) {
  const { colors, scheme } = useTheme();
  const minutes = hhmmToMinutes(value);
  const selection = new Date();
  selection.setHours(Math.floor(minutes / 60), minutes % 60, 0, 0);
  return (
    <View style={styles.formRow}>
      <Text variant="smallStrong" style={styles.formLabel}>
        {label}
      </Text>
      <Host matchContents colorScheme={scheme}>
        <DatePicker
          selection={selection}
          displayedComponents={['hourAndMinute']}
          onDateChange={(d) => {
            const hhmm = minutesToHHMM(d.getHours() * 60 + d.getMinutes());
            if (hhmm !== value) onChange(hhmm);
          }}
          modifiers={[datePickerStyle('compact'), labelsHidden(), environment('locale', pickerLocale()), tint(colors.ink), a11yLabel(label), accessibilityIdentifier(testID)]}
        />
      </Host>
    </View>
  );
}

function TimeStepper({ label, value, onChange, stepMinutes = 15, testID = 'time-field' }: TimeFieldProps) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const minutes = hhmmToMinutes(value);
  const set = (m: number) => onChange(minutesToHHMM(((m % 1440) + 1440) % 1440));
  return (
    <View style={{ gap: space.xs + 2 }}>
      <Text variant="smallStrong">{label}</Text>
      <View
        style={[styles.field, { borderColor: colors.line, backgroundColor: colors.surface, justifyContent: 'space-between' }]}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={label}
        accessibilityValue={{ text: value }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={(e) => set(minutes + (e.nativeEvent.actionName === 'increment' ? stepMinutes : -stepMinutes))}
        testID={testID}
      >
        <IconButton icon="minus" label={t('dateField.minus', { count: stepMinutes })} onPress={() => set(minutes - stepMinutes)} testID={`${testID}-minus`} />
        <Text variant="bodyStrong">{value}</Text>
        <IconButton icon="plus" label={t('dateField.plus', { count: stepMinutes })} onPress={() => set(minutes + stepMinutes)} testID={`${testID}-plus`} />
      </View>
    </View>
  );
}

/** Small helper button row for quick dates. */
export function QuickDates({ onPick, dates }: { onPick: (d: string) => void; dates: Array<{ label: string; date: string }> }) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
      {dates.map((d) => (
        <Button key={d.date} label={d.label} size="sm" variant="secondary" onPress={() => onPick(d.date)} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  row: { flexDirection: 'row' },
  cellText: { flex: 1, textAlign: 'center' },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  cell: { width: `${100 / 7}%`, aspectRatio: 1, alignItems: 'center', justifyContent: 'center', borderRadius: radius.pill, borderColor: 'transparent' },
  dot: { width: 4, height: 4, borderRadius: 2, marginTop: 2 },
  field: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 50, borderRadius: radius.md, borderWidth: hairline * 2, paddingHorizontal: space.md },
  formRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: space.sm, minHeight: 44 },
  formLabel: { flexShrink: 1 },
  capsule: { minHeight: 44, justifyContent: 'center', paddingHorizontal: space.md, borderRadius: radius.sm },
  graphical: { alignSelf: 'stretch', minHeight: 320 },
});
