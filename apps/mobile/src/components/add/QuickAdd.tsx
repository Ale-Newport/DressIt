import * as Haptics from 'expo-haptics';
import { type Href, useRouter } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Divider, Icon, type IconName, IconButton, ListRow, Text, useToast } from '@/components/ui';
import { pickFromLibrary, pickLive } from '@/lib/media';
import { startPhotoDrafts, startPhotoImport } from '@/state/quickImport';
import { radius, space, useTheme } from '@/theme';

/** Opens "Añadir" (the `/add` sheet) from the toolbar "+", empty states and deep links. */
export function useQuickAdd(): { open: () => void } {
  const router = useRouter();
  const open = useCallback(() => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    router.push('/add');
  }, [router]);
  return useMemo(() => ({ open }), [open]);
}

/** Let the sheet finish closing before presenting the next modal screen. */
const SHEET_CLOSE_DELAY = 350;

type Secondary = { key: 'catalog' | 'look' | 'link' | 'scan' | 'text' | 'manual'; icon: IconName; href: Href };
const SECONDARY: Secondary[] = [
  { key:'catalog',icon:'search',href:'/shop/search' },
  { key: 'look', icon: 'layers', href: '/outfit/builder' },
  { key: 'link', icon: 'link', href: '/import/link' },
  { key: 'scan', icon: 'maximize', href: '/capture/scan' },
  { key: 'text', icon: 'file-text', href: '/capture/text' },
  { key: 'manual', icon: 'edit-3', href: '/garment/new' },
];

/**
 * Every way to add something, with the two that matter most (camera and photos) as large targets:
 * two taps from Hoy or Armario to a photo of a garment. Photos picked from the library start being
 * transformed as they are tapped and appear in the wardrobe once chosen; nothing else to confirm.
 * Rendered by the `/add` route as a native form sheet sized to its content.
 */
export function QuickAddContent() {
  const { t } = useTranslation('wardrobe');
  const { t: tc } = useTranslation();
  const router = useRouter();
  const toast = useToast();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const [busy, setBusy] = useState(false);

  const then = (fn: () => void) => {
    router.back();
    setTimeout(fn, SHEET_CLOSE_DELAY);
  };

  const fromLibrary = async () => {
    setBusy(true);
    try {
      const unreadable = () => toast.show({ message: t('add.pickError'), tone: 'error' });
      let picked = await pickLive(startPhotoDrafts({ onUnreadable: unreadable }), { limit: 60, cancelLabel: tc('actions.cancel'), doneLabel: t('quickAdd.pickDone') });
      if (picked === null) {
        const res = await pickFromLibrary({ multiple: true, limit: 60 });
        picked = res.status === 'ok' ? startPhotoImport(res.uris).length : 0;
      }
      if (picked) {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
        then(() => router.navigate('/armario'));
      }
    } catch {
      toast.show({ message: t('add.pickError'), tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScrollView
      // Sized to its content (the sheet fits it); scrolls only when the largest text sizes need more room.
      style={{ flexGrow: 0, maxHeight: height - insets.top - space.huge }}
      contentContainerStyle={[styles.content, { paddingBottom: Math.max(insets.bottom, space.lg) }]}
      testID="add-sheet"
    >
      <View style={styles.header}>
        <Text variant="heading" style={{ flex: 1 }}>
          {t('quickAdd.title')}
        </Text>
        <IconButton icon="x" variant="filled" size={18} label={tc('actions.close')} onPress={() => router.back()} testID="add-sheet-close" />
      </View>
      <View style={styles.bigRow}>
        <BigAction icon="camera" label={t('quickAdd.camera')} hint={t('quickAdd.cameraHint')} onPress={() => then(() => router.push('/capture/camera'))} testID="add-sheet-camera" />
        <BigAction icon="image" label={t('quickAdd.gallery')} hint={t('quickAdd.galleryHint')} onPress={busy ? undefined : fromLibrary} testID="add-sheet-gallery" />
      </View>
      <View>
        {SECONDARY.map((o, i) => (
          <View key={o.key}>
            <ListRow
              icon={o.icon}
              title={t(`quickAdd.${o.key}`)}
              subtitle={t(`quickAdd.${o.key}Hint`)}
              onPress={busy ? undefined : () => then(() => router.push(o.href))}
              testID={`add-sheet-${o.key}`}
            />
            {i < SECONDARY.length - 1 ? <Divider inset={48} /> : null}
          </View>
        ))}
      </View>
    </ScrollView>
  );
}

function BigAction({ icon, label, hint, onPress, testID }: { icon: IconName; label: string; hint: string; onPress?: () => void; testID: string }) {
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityState={{ disabled: !onPress }}
      testID={testID}
      style={({ pressed }) => [styles.big, { backgroundColor: colors.surfaceAlt, transform: [{ scale: pressed ? 0.97 : 1 }], opacity: onPress ? 1 : 0.5 }]}
    >
      <View style={[styles.bigIcon, { backgroundColor: colors.ink }]}>
        <Icon name={icon} size={22} color={colors.inkInverse} />
      </View>
      <View style={{ gap: 2 }}>
        <Text variant="subheading">{label}</Text>
        <Text variant="caption" tone="muted">
          {hint}
        </Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: space.xl, paddingTop: space.xl, gap: space.lg },
  header: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  bigRow: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md },
  big: { flexGrow: 1, flexBasis: 140, borderRadius: radius.xl, padding: space.lg, gap: space.lg, minHeight: 148, justifyContent: 'flex-start' },
  bigIcon: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
});
