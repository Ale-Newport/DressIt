import { StyleSheet, useWindowDimensions, View } from 'react-native';

import { Icon, type IconName, Text } from '@/components/ui';
import { options } from '@/lib/vocab';
import { radius, space, useTheme } from '@/theme';

import { PopPressable } from './Pop';

const OCCASION_ICONS: Record<string, IconName> = {
  dia_informal: 'sun',
  universidad: 'book-open',
  trabajo: 'briefcase',
  oficina_formal: 'clipboard',
  entrevista: 'user-check',
  cena: 'moon',
  fiesta: 'music',
  boda: 'gift',
  viaje: 'map',
  gimnasio: 'activity',
  actividad_deportiva: 'zap',
  paseo: 'navigation',
  cita: 'heart',
  evento_especial: 'star',
};

export interface OccasionPickerProps {
  value: string[];
  onChange: (value: string[]) => void;
}

/** Icon tiles for the occasions the user usually dresses for (multi-select). */
export function OccasionPicker({ value, onChange }: OccasionPickerProps) {
  const { colors } = useTheme();
  const { width } = useWindowDimensions();
  const columns = width >= 400 ? 3 : 2;
  const cell = Math.floor((Math.min(width, 560) - space.xxl * 2 - space.sm * (columns - 1)) / columns);
  return (
    <View style={[styles.grid, { gap: space.sm }]}>
      {options.occasions.map((o) => {
        const selected = value.includes(o.id);
        return (
          <PopPressable
            key={o.id}
            selected={selected}
            onPress={() => onChange(selected ? value.filter((x) => x !== o.id) : [...value, o.id])}
            accessibilityRole="checkbox"
            accessibilityLabel={o.label}
            accessibilityState={{ checked: selected }}
            testID={`pref-context-${o.id}`}
            style={[styles.tile, { width: cell, backgroundColor: selected ? colors.ink : colors.surfaceAlt }]}
          >
            <Icon name={OCCASION_ICONS[o.id] ?? 'star'} size={20} color={selected ? colors.inkInverse : colors.ink} />
            <Text variant="smallStrong" color={selected ? colors.inkInverse : colors.ink} numberOfLines={2}>
              {o.label}
            </Text>
          </PopPressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  tile: { minHeight: 84, borderRadius: radius.md, padding: space.md, justifyContent: 'space-between', gap: space.sm },
});
