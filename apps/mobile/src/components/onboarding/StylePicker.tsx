import type { StyleId } from '@dressit/shared';
import { Image } from 'expo-image';
import { StyleSheet, useWindowDimensions, View } from 'react-native';

import { Icon, Text } from '@/components/ui';
import { options } from '@/lib/vocab';
import { radius, space, useTheme } from '@/theme';

import { PopPressable } from './Pop';
import { STYLE_IMAGES } from './styleImages';

export interface StylePickerProps {
  value: StyleId[];
  onChange: (value: StyleId[]) => void;
}

/** Two-column grid of flat-lay photos; tap to pick as many styles as you like. */
export function StylePicker({ value, onChange }: StylePickerProps) {
  const { colors } = useTheme();
  const { width } = useWindowDimensions();
  const cardWidth = Math.floor((Math.min(width, 560) - space.xxl * 2 - space.md) / 2);
  const toggle = (id: StyleId) => onChange(value.includes(id) ? value.filter((s) => s !== id) : [...value, id]);

  return (
    <View style={styles.grid} accessibilityLabel="Estilos">
      {options.styles.map((o) => {
        const selected = value.includes(o.id);
        return (
          <PopPressable
            key={o.id}
            selected={selected}
            onPress={() => toggle(o.id)}
            accessibilityRole="checkbox"
            accessibilityLabel={o.label}
            accessibilityState={{ checked: selected }}
            testID={`pref-style-${o.id}`}
            style={{ width: cardWidth, gap: space.xs + 2 }}
          >
            <View style={[styles.photo, { height: Math.round(cardWidth * 1.2), backgroundColor: colors.photo, borderColor: selected ? colors.ink : 'transparent' }]}>
              <Image source={STYLE_IMAGES[o.id]} style={StyleSheet.absoluteFill} contentFit="cover" transition={120} accessible={false} />
              {selected ? (
                <View style={[styles.badge, { backgroundColor: colors.ink }]}>
                  <Icon name="check" size={14} color={colors.inkInverse} />
                </View>
              ) : null}
            </View>
            <Text variant={selected ? 'smallStrong' : 'small'} numberOfLines={1}>
              {o.label}
            </Text>
          </PopPressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md, rowGap: space.lg },
  photo: { borderRadius: radius.md, overflow: 'hidden', borderWidth: 2 },
  badge: { position: 'absolute', top: space.sm, right: space.sm, width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
});
