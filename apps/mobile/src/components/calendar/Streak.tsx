import { StyleSheet, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { useTranslation } from 'react-i18next';

import { space, useTheme } from '@/theme';

import { Text } from '../ui';

/** A small solid flame (drawn for DressIt): the streak mark. */
export function FlameIcon({ size = 20, color }: { size?: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" accessible={false}>
      <Path
        fill={color}
        d="M13.2 1.8c.5 3.1-.9 4.9-2.5 6.6-1.7 1.8-3.7 3.6-3.7 6.9C7 19.1 9.3 22 12.4 22c3.3 0 5.6-2.6 5.6-6.2 0-2.6-1.3-4.5-2.7-6-.2 1.5-.9 2.6-1.9 3.2.4-3.8-.2-8.1-.2-11.2z"
      />
    </Svg>
  );
}

/**
 * Streak of consecutive days with a logged look: flame + number. Muted while today is not logged yet
 * (the streak is still alive until the day ends).
 */
export function StreakBadge({ streak, loggedToday, testID = 'calendar-streak' }: { streak: number; loggedToday: boolean; testID?: string }) {
  const { colors } = useTheme();
  const { t } = useTranslation('calendar');
  const active = streak > 0 && loggedToday;
  const color = active ? colors.ink : colors.inkSubtle;
  return (
    <View
      style={styles.row}
      accessible
      accessibilityRole="text"
      accessibilityLabel={`${t('streak.a11y', { count: streak })}${streak > 0 && !loggedToday ? `. ${t('streak.keepItUp')}` : ''}`}
      testID={testID}
    >
      <FlameIcon size={24} color={color} />
      <Text variant="title" color={color} maxFontSizeMultiplier={1.2} style={styles.number} testID={`${testID}-count`}>
        {streak}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space.xxs },
  number: { fontSize: 24, lineHeight: 28 },
});
