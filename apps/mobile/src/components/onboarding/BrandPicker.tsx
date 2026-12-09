import { Image } from 'expo-image';
import { useMemo, useState } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';

import { Button, Icon, Text, TextField } from '@/components/ui';
import { radius, space, useTheme } from '@/theme';

import { brandInitials, brandKey, findBrand, searchBrands, toggleBrand } from './brands';
import { PopPressable } from './Pop';

export interface BrandPickerProps {
  value: string[];
  onChange: (value: string[]) => void;
  labels: { search: string; add: (name: string) => string; none: string };
}

/**
 * The brand as a typographic tile (its initials in bold type). No remote logo: fetching one from a favicon
 * service would send the user's IP address and the brands they browse to a third party (Google).
 */
export function BrandLogo({ name, size = 40 }: { name: string; domain?: string | null; size?: number }) {
  const { colors } = useTheme();
  return (
    <View style={[styles.fallback, { width: size, height: size, borderRadius: size / 2, backgroundColor: colors.surfaceAlt }]} testID={`brand-fallback-${brandKey(name)}`}>
      <Text variant="smallStrong" style={{ fontSize: size * 0.36, lineHeight: size * 0.44, letterSpacing: -0.4 }} numberOfLines={1}>
        {brandInitials(name)}
      </Text>
    </View>
  );
}

/** Search-and-pick grid of brand logos (multi-select), plus free-text brands. */
export function BrandPicker({ value, onChange, labels }: BrandPickerProps) {
  const { colors } = useTheme();
  const { width } = useWindowDimensions();
  const [query, setQuery] = useState('');
  const columns = width >= 400 ? 4 : 3;
  const cell = Math.floor((Math.min(width, 560) - space.xxl * 2 - space.sm * (columns - 1)) / columns);
  const selectedKeys = useMemo(() => new Set(value.map(brandKey)), [value]);
  const custom = value.filter((b) => !findBrand(b));
  const matches = searchBrands(query);
  const q = query.trim();
  const exact = q ? findBrand(q) ?? custom.find((b) => brandKey(b) === brandKey(q)) : undefined;

  const add = () => {
    if (!q) return;
    if (!selectedKeys.has(brandKey(q))) onChange(toggleBrand(value, q));
    setQuery('');
  };

  const tile = (name: string, domain: string | null) => {
    const selected = selectedKeys.has(brandKey(name));
    return (
      <PopPressable
        key={name}
        selected={selected}
        onPress={() => onChange(toggleBrand(value, name))}
        accessibilityRole="checkbox"
        accessibilityLabel={name}
        accessibilityState={{ checked: selected }}
        testID={`brand-${brandKey(name)}`}
        style={[styles.tile, { width: cell, borderColor: selected ? colors.ink : colors.line, backgroundColor: colors.surface }]}
      >
        <BrandLogo name={name} domain={domain} />
        <Text variant="caption" numberOfLines={1} align="center" tone={selected ? 'default' : 'muted'}>
          {name}
        </Text>
        {selected ? (
          <View style={[styles.badge, { backgroundColor: colors.ink }]}>
            <Icon name="check" size={11} color={colors.inkInverse} />
          </View>
        ) : null}
      </PopPressable>
    );
  };

  return (
    <View style={{ gap: space.lg }}>
      <TextField
        value={query}
        onChangeText={setQuery}
        placeholder={labels.search}
        accessibilityLabel={labels.search}
        icon="search"
        autoCorrect={false}
        autoCapitalize="words"
        returnKeyType="done"
        onSubmitEditing={add}
        onClear={() => setQuery('')}
        testID="pref-brand-input"
      />
      {q && !exact ? <Button label={labels.add(q)} icon="plus" variant="secondary" onPress={add} testID="pref-brand-add" /> : null}
      <View style={[styles.grid, { gap: space.sm }]}>
        {(q ? custom.filter((b) => brandKey(b).includes(brandKey(q))) : custom).map((b) => tile(b, null))}
        {matches.map((b) => tile(b.name, b.domain))}
      </View>
      {q && !matches.length && !custom.length ? (
        <Text variant="small" tone="muted">
          {labels.none}
        </Text>
      ) : null}
    </View>
  );
}


const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  tile: { alignItems: 'center', gap: space.sm, paddingVertical: space.md, paddingHorizontal: space.xs, borderRadius: radius.md, borderWidth: 1.5 },
  fallback: { alignItems: 'center', justifyContent: 'center' },
  badge: { position: 'absolute', top: 6, right: 6, width: 18, height: 18, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
});
