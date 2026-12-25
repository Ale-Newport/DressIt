import type { OutfitDto } from '@dressit/shared';
import { Link } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';

import { Icon, type IconName, OutfitCanvas, Text } from '@/components/ui';
import { occasionLabel } from '@/lib/vocab';
import { radius, space, useLargeText, useTheme } from '@/theme';

export interface LookCardProps {
  outfit: OutfitDto;
  width: number;
  busy?: 'wear' | 'save' | 'reject' | null;
  onWear: () => void;
  onToggleSave: () => void;
  onSwap: () => void;
  onReject: () => void;
  onMore: () => void;
  testID: string;
}

/**
 * One suggested look, editorial style: the outfit large on soft grey, a one-line reason, and the one
 * action that matters ("Me lo pongo", which logs it in the calendar) next to quiet round buttons.
 * Tapping the look opens it; a long press shows the same actions in the system context menu (iOS),
 * and VoiceOver lists them as actions.
 */
export function LookCard({ outfit, width, busy, onWear, onToggleSave, onSwap, onReject, onMore, testID }: LookCardProps) {
  const { t } = useTranslation('home');
  const { colors } = useTheme();
  const large = useLargeText();
  const worn = outfit.status === 'worn';
  const reason = outfit.explanation[0] ?? outfit.weatherNote ?? null;
  const title = outfit.name ?? (outfit.occasion ? occasionLabel(outfit.occasion) : t('look.fallbackTitle'));
  const saveLabel = outfit.isSaved ? t('actions.unsave') : t('actions.save');
  const run: Record<string, () => void> = {
    wear: onWear,
    save: onToggleSave,
    swap: onSwap,
    reject: onReject,
  };
  return (
    <View style={{ width, gap: space.md }} testID={testID}>
      <Link href={{ pathname: '/outfit/[id]', params: { id: outfit.id } }} asChild>
        <Link.Trigger>
          <Pressable
            accessibilityActions={[
              ...(worn ? [] : [{ name: 'wear', label: t('look.wear') }]),
              { name: 'save', label: saveLabel },
              { name: 'swap', label: t('actions.swap') },
              { name: 'reject', label: t('actions.reject') },
            ]}
            onAccessibilityAction={(e) => run[e.nativeEvent.actionName]?.()}
            accessibilityRole="button"
            accessibilityLabel={`${title}. ${outfit.items
              .map((i) => i.garment?.name ?? i.candidateProduct?.title ?? '')
              .filter(Boolean)
              .join(', ')}`}
            accessibilityHint={t('look.openHint')}
            style={({ pressed }) => [
              styles.stage,
              {
                backgroundColor: colors.photo,
                transform: [{ scale: pressed ? 0.985 : 1 }],
              },
            ]}
            testID={`${testID}-open`}
          >
            <OutfitCanvas items={outfit.items} style={styles.canvas} testID={`${testID}-canvas`} />
            <View style={styles.topRow} pointerEvents="box-none">
              {outfit.occasion ? (
                <View style={[styles.pill, { backgroundColor: colors.surface }]}>
                  <Text variant="caption" maxFontSizeMultiplier={1.6}>{occasionLabel(outfit.occasion)}</Text>
                </View>
              ) : (
                <View />
              )}
              <Round icon="heart" label={saveLabel} onPress={onToggleSave} filled={outfit.isSaved} busy={busy === 'save'} testID={`${testID}-save`} />
            </View>
          </Pressable>
        </Link.Trigger>
        <Link.Menu title={title}>
          {worn ? null : <Link.MenuAction title={t('look.wear')} icon="sun.max" onPress={onWear} />}
          <Link.MenuAction title={saveLabel} icon={outfit.isSaved ? 'heart.slash' : 'heart'} onPress={onToggleSave} />
          <Link.MenuAction title={t('actions.swap')} icon="shuffle" onPress={onSwap} />
          <Link.MenuAction title={t('actions.reject')} icon="hand.thumbsdown" destructive onPress={onReject} />
        </Link.Menu>
      </Link>
      <View style={{ gap: 2 }}>
        <Text variant="heading" numberOfLines={large ? undefined : 1}>
          {title}
        </Text>
        {reason ? (
          <Text variant="small" tone="muted" numberOfLines={large ? undefined : 2}>
            {reason}
          </Text>
        ) : null}
      </View>
      <View style={[styles.actions, large && styles.actionsLarge]}>
        <Pressable
          onPress={onWear}
          disabled={worn || busy === 'wear'}
          accessibilityRole="button"
          accessibilityLabel={worn ? t('actions.worn') : t('look.wear')}
          accessibilityHint={t('look.wearHint')}
          accessibilityState={{ disabled: worn, busy: busy === 'wear' }}
          style={({ pressed }) => [
            styles.wear,
            large && styles.wearLarge,
            {
              backgroundColor: worn ? colors.successSoft : colors.ink,
              opacity: pressed ? 0.85 : 1,
            },
          ]}
          testID={`${testID}-wear`}
        >
          {busy === 'wear' ? (
            <ActivityIndicator color={colors.inkInverse} size="small" />
          ) : (
            <Icon name={worn ? 'check' : 'sun'} size={18} color={worn ? colors.success : colors.inkInverse} />
          )}
          <Text variant="button" color={worn ? colors.success : colors.inkInverse}>
            {worn ? t('actions.worn') : t('look.wear')}
          </Text>
        </Pressable>
        <Round icon="shuffle" label={t('actions.swap')} onPress={onSwap} testID={`${testID}-swap`} />
        <Round icon="x" label={t('actions.reject')} onPress={onReject} busy={busy === 'reject'} testID={`${testID}-reject`} />
        <Round icon="more-horizontal" label={t('actions.more')} onPress={onMore} testID={`${testID}-more`} />
      </View>
    </View>
  );
}

function Round({ icon, label, onPress, filled, busy, testID }: { icon: IconName; label: string; onPress: () => void; filled?: boolean; busy?: boolean; testID: string }) {
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={busy}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: !!filled, busy: !!busy }}
      hitSlop={4}
      style={({ pressed }) => [
        styles.round,
        {
          backgroundColor: filled ? colors.ink : colors.surfaceAlt,
          opacity: pressed ? 0.7 : 1,
        },
      ]}
      testID={testID}
    >
      {busy ? <ActivityIndicator size="small" color={colors.inkMuted} /> : <Icon name={icon} size={18} color={filled ? colors.inkInverse : colors.ink} />}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  stage: {
    width: '100%',
    aspectRatio: 4 / 5,
    borderRadius: radius.xl,
    overflow: 'hidden',
  },
  canvas: { flex: 1 },
  topRow: {
    position: 'absolute',
    top: space.md,
    left: space.md,
    right: space.md,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  pill: {
    paddingHorizontal: space.md,
    paddingVertical: 5,
    borderRadius: radius.pill,
  },
  actions: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  wear: {
    flex: 1,
    minHeight: 48,
    paddingVertical: space.xs,
    paddingHorizontal: space.md,
    borderRadius: radius.pill,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
  },
  // Very large text: the main button takes its own row above the round ones.
  actionsLarge: { flexWrap: 'wrap' },
  wearLarge: { flex: undefined, width: '100%', paddingHorizontal: space.lg },
  round: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
