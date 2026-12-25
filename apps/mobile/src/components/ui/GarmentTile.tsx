import type { GarmentDto } from '@dressit/shared';
import { ActivityIndicator, Pressable, type PressableProps, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { colorHex, colorLabel, statusLabel, subcategoryLabel } from '@/lib/vocab';
import { radius, space, useLargeText, useTheme } from '@/theme';

import { Badge } from './Badge';
import { AiBadge, CutoutImage } from './CutoutImage';
import { GarmentSilhouette } from './GarmentSilhouette';
import { Icon } from './Icon';
import { Text } from './Text';

export function garmentColor(g: Pick<GarmentDto, 'colors' | 'primaryColor'>): string | null {
  return g.colors[0]?.hex ?? colorHex(g.primaryColor);
}

/** Accessible one-line description: "Camisa blanca de Marca, en la colada". */
export function describeGarment(g: GarmentDto): string {
  const parts = [g.name || subcategoryLabel(g.subcategory)];
  if (g.primaryColor) parts.push(colorLabel(g.primaryColor).toLowerCase());
  if (g.brand) parts.push(`de ${g.brand}`);
  let s = parts.join(' ');
  if (g.status !== 'available') s += `, ${statusLabel(g.status).toLowerCase()}`;
  if (g.favorite) s += ', favorita';
  return s;
}

export interface GarmentTileProps {
  garment: GarmentDto;
  onPress?: () => void;
  onLongPress?: () => void;
  selected?: boolean;
  selectionMode?: boolean;
  showMeta?: boolean;
  testID?: string;
  /** Extra line under the name (e.g. "3 usos"). */
  caption?: string | null;
  /** Narrow grids (3 columns): one short line under the photo. */
  dense?: boolean;
  /** VoiceOver custom actions (mirrors the context menu). */
  accessibilityActions?: PressableProps['accessibilityActions'];
  onAccessibilityAction?: PressableProps['onAccessibilityAction'];
}

export function GarmentTile({ garment, onPress, onLongPress, selected, selectionMode, showMeta = true, testID, caption, dense, accessibilityActions, onAccessibilityAction }: GarmentTileProps) {
  const { colors } = useTheme();
  const large = useLargeText();
  const { t } = useTranslation();
  const img = garment.image;
  const label = describeGarment(garment);
  // The studio state takes the corner of the "IA" label, which goes to the top meanwhile.
  const aiOnTop = !!garment.studio && garment.status === 'available' && !garment.isDemo && !!img?.generatedBy;
  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      disabled={!onPress && !onLongPress}
      accessibilityRole={selectionMode ? 'checkbox' : 'button'}
      accessibilityLabel={label}
      accessibilityState={selectionMode ? { checked: !!selected } : undefined}
      accessibilityActions={accessibilityActions}
      onAccessibilityAction={onAccessibilityAction}
      testID={testID ?? `garment-tile-${garment.id}`}
      style={({ pressed }) => [styles.tile, dense && styles.tileDense, { transform: [{ scale: pressed ? 0.97 : 1 }] }]}
    >
      <View
        style={[
          styles.media,
          { backgroundColor: colors.photo, borderColor: selected ? colors.ink : 'transparent' },
          garment.status !== 'available' && styles.dimmed,
        ]}
      >
        {img ? (
          <CutoutImage image={img} inset={0.1} compactLabel aiLabel={!aiOnTop} recyclingKey={garment.id} testID={`${testID ?? `garment-tile-${garment.id}`}-image`} />
        ) : (
          <GarmentSilhouette
            category={garment.category}
            subcategory={garment.subcategory}
            color={garmentColor(garment)}
            testID={`${testID ?? `garment-tile-${garment.id}`}-placeholder`}
          />
        )}
        <View style={styles.topRow} pointerEvents="none">
          {garment.isDemo ? <Badge label={t('badges.demo')} tone="inverse" overPhoto /> : aiOnTop ? <View style={styles.aiOnTop}><AiBadge compact style={styles.aiInline} /></View> : <View />}
          {selectionMode ? (
            <View style={[styles.check, { backgroundColor: selected ? colors.accent : colors.surface, borderColor: colors.lineStrong }]}>
              {selected ? <Icon name="check" size={14} color={colors.accentInk} /> : null}
            </View>
          ) : garment.favorite ? (
            <Icon name="heart" size={16} color={colors.accent} />
          ) : null}
        </View>
        {garment.status !== 'available' ? (
          <View style={styles.status} pointerEvents="none">
            <Badge label={statusLabel(garment.status)} tone="warning" overPhoto />
          </View>
        ) : garment.studio ? (
          <View style={[styles.status, styles.studio, { backgroundColor: colors.surface }]} pointerEvents="none" testID={`${testID ?? `garment-tile-${garment.id}`}-studio`}>
            {garment.studio === 'processing' ? <ActivityIndicator size="small" color={colors.inkMuted} style={styles.spinner} /> : <View style={[styles.dot, { backgroundColor: colors.accent }]} />}
            <Text variant="caption" color={colors.ink} style={styles.studioText} numberOfLines={large ? undefined : 1} maxFontSizeMultiplier={1.6}>
              {garment.studio === 'preview' ? t('studio.preview') : t('studio.processing')}
            </Text>
          </View>
        ) : null}
      </View>
      {showMeta ? (
        <View style={styles.meta}>
          <Text variant={dense ? 'caption' : 'smallStrong'} numberOfLines={large ? undefined : 1}>
            {garment.name || subcategoryLabel(garment.subcategory)}
          </Text>
          {dense ? null : (
            <Text variant="caption" tone="muted" numberOfLines={large ? undefined : 1}>
              {caption ?? (garment.brand ? `${garment.brand} · ${subcategoryLabel(garment.subcategory)}` : subcategoryLabel(garment.subcategory))}
            </Text>
          )}
        </View>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  tile: { flex: 1, gap: space.sm },
  tileDense: { gap: space.xs },
  media: { width: '100%', aspectRatio: 4 / 5, borderRadius: radius.lg, overflow: 'hidden', borderWidth: 2 },
  studio: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, maxWidth: '92%' },
  studioText: { fontSize: 11, lineHeight: 14, flexShrink: 1 },
  spinner: { transform: [{ scale: 0.6 }], width: 12, height: 12 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  dimmed: { opacity: 0.7 },
  // In the row instead of floating, so the label can grow without leaving the photo.
  aiOnTop: { marginLeft: -space.xs, marginTop: -space.xs },
  aiInline: { position: 'relative', left: 0, bottom: 0, maxWidth: undefined },
  topRow: { position: 'absolute', top: space.sm, left: space.sm, right: space.sm, flexDirection: 'row', justifyContent: 'space-between' },
  check: { width: 24, height: 24, borderRadius: 12, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  status: { position: 'absolute', bottom: space.sm, left: space.sm, maxWidth: '92%' },
  meta: { gap: 1, paddingHorizontal: 2 },
});
