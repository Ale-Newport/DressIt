import { useState } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';

import { Icon, Text } from '@/components/ui';
import { options } from '@/lib/vocab';
import { space, useTheme } from '@/theme';

import { PopPressable } from './Pop';
import { StepScale } from './StepScale';

export type ColorMode = 'favorite' | 'avoided';

export interface ColorPickerProps {
  favorite: string[];
  avoided: string[];
  onChange: (next: { favoriteColors: string[]; avoidedColors: string[] }) => void;
  labels: { favorite: string; avoided: string; liked: string; disliked: string };
}

/** Relative luminance (sRGB) of a #rrggbb colour, 0–1. */
export function luminance(hex: string): number {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return 0.5;
  const n = parseInt(m[1]!, 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * ch[0]! + 0.7152 * ch[1]! + 0.0722 * ch[2]!;
}

/**
 * Moves a colour into the list of the current mode (or out of it when it's already there). A
 * colour can't be both liked and avoided.
 */
export function toggleColor(mode: ColorMode, id: string, favorite: string[], avoided: string[]) {
  if (mode === 'favorite') {
    const on = favorite.includes(id);
    return { favoriteColors: on ? favorite.filter((c) => c !== id) : [...favorite, id], avoidedColors: avoided.filter((c) => c !== id) };
  }
  const on = avoided.includes(id);
  return { avoidedColors: on ? avoided.filter((c) => c !== id) : [...avoided, id], favoriteColors: favorite.filter((c) => c !== id) };
}

/** Swatch grid with a "Me gustan / Prefiero evitar" switch. */
export function ColorPicker({ favorite, avoided, onChange, labels }: ColorPickerProps) {
  const { colors } = useTheme();
  const { width } = useWindowDimensions();
  const [mode, setMode] = useState<ColorMode>('favorite');
  const columns = width >= 400 ? 5 : 4;
  const cell = Math.floor((Math.min(width, 560) - space.xxl * 2 - space.sm * (columns - 1)) / columns);
  const swatch = Math.min(56, cell - 10);

  return (
    <View style={{ gap: space.xl }}>
      <StepScale
        options={[
          { id: 'favorite' as const, label: `${labels.favorite}${favorite.length ? ` · ${favorite.length}` : ''}` },
          { id: 'avoided' as const, label: `${labels.avoided}${avoided.length ? ` · ${avoided.length}` : ''}` },
        ]}
        value={mode}
        onChange={setMode}
        accessibilityLabel={labels.favorite}
        testIDPrefix="color-mode"
      />
      <View style={[styles.grid, { gap: space.sm, rowGap: space.lg }]}>
        {options.colors.map((c) => {
          const liked = favorite.includes(c.id);
          const disliked = avoided.includes(c.id);
          const selected = mode === 'favorite' ? liked : disliked;
          const light = luminance(c.hex) > 0.45;
          const mark = light ? colors.ink : '#FFFFFF';
          return (
            <PopPressable
              key={c.id}
              selected={liked || disliked}
              onPress={() => onChange(toggleColor(mode, c.id, favorite, avoided))}
              accessibilityRole="checkbox"
              accessibilityLabel={c.label}
              accessibilityState={{ checked: selected }}
              accessibilityValue={liked ? { text: labels.liked } : disliked ? { text: labels.disliked } : undefined}
              testID={`color-${c.id}`}
              style={{ width: cell, alignItems: 'center', gap: space.xs + 2 }}
            >
              <View style={[styles.ring, { width: swatch + 8, height: swatch + 8, borderRadius: (swatch + 8) / 2, borderColor: liked ? colors.ink : 'transparent' }]}>
                <View style={[styles.swatch, { width: swatch, height: swatch, borderRadius: swatch / 2, borderColor: colors.lineStrong }]}>
                  <View style={[StyleSheet.absoluteFill, { backgroundColor: c.hex, opacity: disliked ? 0.3 : 1 }]} />
                  {liked ? <Icon name="check" size={20} color={mark} /> : null}
                  {disliked ? <View style={[styles.slash, { backgroundColor: colors.ink, width: swatch * 1.1 }]} /> : null}
                </View>
              </View>
              <Text variant="caption" tone={liked || disliked ? 'default' : 'muted'} numberOfLines={2} align="center">
                {c.label}
              </Text>
            </PopPressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  ring: { borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  swatch: { borderWidth: StyleSheet.hairlineWidth, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  slash: { position: 'absolute', height: 2, transform: [{ rotate: '-45deg' }] },
});
